import "server-only";
import { z } from "zod";
import { canonicalJson, ruleContentHash, ruleSchema, statePackSchema, type Rule } from "./model";
import type { RulesConnection } from "./persistence";
import { importedEnvelope } from "./packs";
import { evidenceDigest, evidenceForRule, ruleCitations, sourceParagraphs } from "./review-evidence";
import { sourceCheckWindow } from "./freshness";
import type { RuleCandidateContext } from "./review-types";
import type { AffectedRule, SourceChange } from "./source-invalidation";

export type CandidateRef = { itemId: string; revision: number };
export type SourceRecheck = {
  parentRuleId: string; parentVersion: number; parentRevision: number; parentContentHash: string;
  transitionKey: string; sourceId: string; oldHash: string; newHash: string; sourceReviewItemId: string;
};
const id = z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), hash = z.string().regex(/^[a-f0-9]{64}$/);
const recheckSchema = z.strictObject({ parentRuleId: id, parentVersion: z.number().int().positive(), parentRevision: z.number().int().positive(),
  parentContentHash: hash, transitionKey: hash, sourceId: id, oldHash: hash, newHash: hash, sourceReviewItemId: z.uuid() });

async function dependenciesCurrent(db: RulesConnection, rule: Rule, context: RuleCandidateContext, now: Date) {
  const ids = [...new Set(ruleCitations(rule, context).map(citation => citation.sourceId))];
  const sources = (await db.query<{ health: string; intervalDays: number; lastSuccessAt: Date | string | null; nextDueAt: Date | string }>(`SELECT health,interval_days AS "intervalDays",last_success_at AS "lastSuccessAt",next_due_at AS "nextDueAt"
    FROM rule_sources WHERE source_id=ANY($1::text[])`, [ids])).rows;
  return sources.length === ids.length && sources.every(source => source.health === "healthy" && source.lastSuccessAt !== null
    && new Date(source.lastSuccessAt) <= now && !sourceCheckWindow(source, now).overdue);
}

// Internal check authority comes from persisted system provenance, never from a
// request-supplied flag or a synthetic owner account. Called under check locks.
export async function sourceRecheckAllowed(db: RulesConnection, itemId: string, selected: { rule: Rule; context: RuleCandidateContext; revision: number }, now: Date) {
  const item = (await db.query<{ context: Record<string, unknown>; revision: number; cause: string; state: string }>("SELECT context,revision,cause,state FROM rule_review_items WHERE id=$1", [itemId])).rows[0];
  if (!item || item.cause !== "candidate" || item.state !== "pending" || Number(item.revision) !== selected.revision || item.context.origin !== "recheck") return false;
  const parsed = recheckSchema.safeParse(item.context.recheck);
  if (!parsed.success) return false;
  const marker = parsed.data;
  const parent = (await db.query<{ envelope: unknown; pack: unknown; status: string; revision: number }>(`SELECT v.envelope,r.pack,p.status,p.revision
    FROM state_rule_versions v JOIN state_pack_releases r ON r.id=v.pack_id JOIN rule_status_projection p USING(rule_id,version)
    WHERE v.rule_id=$1 AND v.version=$2 FOR SHARE OF p`, [marker.parentRuleId, marker.parentVersion])).rows[0];
  if (!parent || parent.status !== "needs-re-check" || Number(parent.revision) !== marker.parentRevision) return false;
  const rule = ruleSchema.safeParse(parent.envelope), pack = statePackSchema.safeParse(parent.pack);
  if (!rule.success || !pack.success || ruleContentHash(rule.data) !== marker.parentContentHash || selected.rule.ruleId !== marker.parentRuleId || selected.rule.version <= marker.parentVersion) return false;
  const warning = await db.query(`SELECT id FROM rule_review_items WHERE id=$1 AND rule_id=$2 AND version=$3 AND cause='source_changed' AND state='pending' AND dedupe_key=$4`,
    [marker.sourceReviewItemId, marker.parentRuleId, marker.parentVersion, `source-change:${marker.transitionKey}:${marker.parentRuleId}:${marker.parentVersion}`]);
  if (!warning.rows.length) return false;
  const context: RuleCandidateContext = { schemaVersion: 1, state: pack.data.state, facts: pack.data.facts, calendars: pack.data.calendars, countyTimeZones: pack.data.countyTimeZones };
  if (canonicalJson(context) !== canonicalJson(selected.context)) return false;
  const snapshot = (await db.query<{ normalized_text: string; page_map: unknown }>("SELECT normalized_text,page_map FROM rule_source_snapshots WHERE source_id=$1 AND hash=$2", [marker.sourceId, marker.newHash])).rows[0];
  if (!snapshot) return false;
  const expected = retargetRuleEvidence({ rule: rule.data, context, sourceId: marker.sourceId, newHash: marker.newHash, text: snapshot.normalized_text, pageMap: snapshot.page_map });
  return expected.ok && selected.rule.status === "AI-drafted" && selected.rule.reviewer === null && selected.rule.lastVerifiedAt === null
    && ruleContentHash({ ...expected.candidate, version: selected.rule.version }) === ruleContentHash(selected.rule)
    && await dependenciesCurrent(db, selected.rule, context, now);
}

// This only retargets evidence. It never edits a claim, locator, calendar or
// effective date to make changed source material appear to support an old rule.
export function retargetRuleEvidence(input: { rule: Rule; context: RuleCandidateContext; sourceId: string; newHash: string; text: string; pageMap: unknown }) {
  const { rule, context, sourceId, newHash, text, pageMap } = input;
  if (rule.effect.kind === "period" && rule.effect.calendarId) {
    const effect = rule.effect;
    const calendar = context.calendars.find(row => row.calendarId === effect.calendarId && row.version === effect.calendarVersion);
    if (calendar?.citations.some(citation => citation.sourceId === sourceId)) return { ok: false as const, code: "calendar_changed" };
  }
  const candidate = structuredClone(rule);
  const commencement = candidate.computedCommencement;
  const citations = [...candidate.citations, ...(candidate.effect.kind === "tax" ? candidate.effect.exemptions.flatMap(row => row.citations) : []),
    ...(commencement ? [commencement.approval, commencement.delay, commencement.countingRule.authority] : [])];
  let changed = 0;
  for (const citation of citations.filter(row => row.sourceId === sourceId)) {
    const start = text.indexOf(citation.quote), end = start + citation.quote.length;
    if (!citation.quote || start < 0 || text.indexOf(citation.quote, start + 1) !== -1) return { ok: false as const, code: "quote_not_unique" };
    const range = /^paragraphs ([1-9]\d*)-([1-9]\d*)$/.exec(citation.locator.section);
    if (range) {
      const paragraphs = sourceParagraphs(text), first = paragraphs[Number(range[1]) - 1], last = paragraphs[Number(range[2]) - 1];
      if (!first || !last || Number(range[2]) < Number(range[1]) || start < first.start || end > last.end) return { ok: false as const, code: "locator_changed" };
    }
    if (citation.locator.page !== null) {
      const page = Array.isArray(pageMap) ? pageMap.find(row => row && typeof row === "object" && row.page === citation.locator.page) : undefined;
      if (!page || !Number.isInteger(page.start) || !Number.isInteger(page.end) || page.start < 0 || page.end > text.length || start < page.start || end > page.end) return { ok: false as const, code: "locator_changed" };
    }
    citation.snapshotHash = newHash; changed++;
  }
  return changed ? { ok: true as const, candidate } : { ok: false as const, code: "dependency_changed" };
}

// Caller holds the parent projection and ingestion transaction. A candidate is
// visible even when AI is disabled; it is never inserted into loaded versions.
export async function createRetargetCandidate(db: RulesConnection, parent: AffectedRule, change: SourceChange): Promise<CandidateRef | null> {
  const row = (await db.query<{ envelope: unknown; pack: unknown }>(`SELECT v.envelope,r.pack FROM state_rule_versions v
    JOIN state_pack_releases r ON r.id=v.pack_id WHERE v.rule_id=$1 AND v.version=$2`, [parent.ruleId, parent.version])).rows[0];
  const parsedRule = ruleSchema.safeParse(row?.envelope), parsedPack = statePackSchema.safeParse(row?.pack);
  if (!parsedRule.success || !parsedPack.success) return null;
  const pack = parsedPack.data, rule = parsedRule.data;
  const context: RuleCandidateContext = { schemaVersion: 1, state: pack.state, facts: pack.facts, calendars: pack.calendars, countyTimeZones: pack.countyTimeZones };
  const snapshot = (await db.query<{ normalized_text: string; page_map: unknown }>("SELECT normalized_text,page_map FROM rule_source_snapshots WHERE source_id=$1 AND hash=$2", [change.sourceId, change.newHash])).rows[0];
  if (!snapshot) return null;
  const retargeted = retargetRuleEvidence({ rule, context, sourceId: change.sourceId, newHash: change.newHash, text: snapshot.normalized_text, pageMap: snapshot.page_map });
  if (!retargeted.ok) return null;
  if (!await dependenciesCurrent(db, retargeted.candidate, context, change.now)) return null;
  const evidence = await evidenceForRule(db, retargeted.candidate, context, change.now, { rejectAmbiguousQuote: true });
  if (!evidence.ok) return null;
  const transitionKey = evidenceDigest({ jobId: change.jobId, sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash });
  const dedupeKey = `source-recheck:${evidenceDigest({ transitionKey, ruleId: rule.ruleId, version: rule.version })}`;
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,38))", [rule.ruleId]);
  // Do not lock an existing candidate under the allocation lock: owner edits
  // take the candidate row first. Revalidation belongs to the check admission.
  const previous = (await db.query<{ id: string; revision: number }>("SELECT id,revision FROM rule_review_items WHERE dedupe_key=$1", [dedupeKey])).rows[0];
  if (previous) return { itemId: previous.id, revision: Number(previous.revision) };
  const max = (await db.query<{ version: number }>(`SELECT max(version)::integer AS version FROM (
    SELECT version FROM state_rule_versions WHERE rule_id=$1 UNION ALL SELECT version FROM rule_review_items WHERE rule_id=$1) versions`, [rule.ruleId])).rows[0].version;
  if (!Number.isInteger(max) || max >= 2_147_483_647) return null;
  const candidate = importedEnvelope({ ...retargeted.candidate, version: max + 1 });
  const recheck: SourceRecheck = { parentRuleId: parent.ruleId, parentVersion: parent.version, parentRevision: parent.revision,
    parentContentHash: ruleContentHash(rule), transitionKey, sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash, sourceReviewItemId: parent.reviewItemId };
  const inserted = (await db.query<{ id: string; revision: number }>(`INSERT INTO rule_review_items
    (rule_id,version,cause,dedupe_key,candidate,context,content_hash,evidence_hash,source_diff_ids,created_at,updated_at)
    VALUES($1,$2,'candidate',$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id,revision`,
  [candidate.ruleId, candidate.version, dedupeKey, JSON.stringify(candidate), JSON.stringify({ ...context, origin: "recheck", recheck }), ruleContentHash(candidate), evidence.evidenceHash,
    JSON.stringify([{ sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash }]), change.now])).rows[0];
  return { itemId: inserted.id, revision: Number(inserted.revision) };
}
