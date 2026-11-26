import { isOperationalReviewCause } from "./review-policy";
import { z } from "zod";
import { canonicalJson, readinessKeys, ruleContentHash, ruleSchema, statePackSchema, type Rule, type StatePack } from "./model";
import { importedEnvelope } from "./packs";
import { isRulesOwner, passingRuleCheck, reviewTransaction } from "./review";
import { ruleCitations, snapshotEvidence, sourceParagraphs } from "./review-evidence";
import { ruleAIAvailability } from "./ai-config";
import { pageNumbers } from "./source-text";
import { citationRange, type SourceQuoteSpan } from "./source-diff";
import { sourceCheckWindow } from "./freshness";
import type { RulesConnection } from "./persistence";
import type { ReviewActor, ReviewFinding, ReviewResult, RuleCandidateContext, RuleCheckView, RuleCorrectionView, RuleEvidenceView, RuleReviewItemView, RuleReviewOverview, RuleReviewView, RuleStatusEventView, RuleReviewQuery, RuleReviewSummary, RuleReviewSourceDetail } from "./review-types";

const target = { itemId: z.uuid(), expectedRevision: z.number().int().positive() };
const disposition = z.strictObject({ ...target, disposition: z.enum(["resolved", "dismissed"]), reason: z.string().trim().min(1).max(2000) });
type Item = { id: string; rule_id: string; version: number; cause: string; state: "pending" | "resolved" | "dismissed"; revision: number; candidate: unknown; context: unknown; content_hash: string | null; evidence_hash: string | null; findings: unknown; source_diff_ids: unknown; created_at: Date | string; updated_at: Date | string; disposition_reason: string | null };
const iso = (value: Date | string) => new Date(value).toISOString();
const optionalIso = (value: Date | string | null) => value === null ? null : iso(value);
const denied = { ok: false as const, code: "not_found" };
const recheckContext = z.strictObject({
  parentRuleId: z.string().min(1), parentVersion: z.number().int().positive(), parentRevision: z.number().int().positive(),
  parentContentHash: z.string().regex(/^[a-f0-9]{64}$/), transitionKey: z.string().min(1), sourceId: z.string().min(1),
  oldHash: z.string().regex(/^[a-f0-9]{64}$/), newHash: z.string().regex(/^[a-f0-9]{64}$/), sourceReviewItemId: z.uuid(),
});
function contextOf(raw: unknown): RuleCandidateContext | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as RuleCandidateContext;
  const recheck = value.origin === "recheck" ? recheckContext.safeParse(value.recheck) : null;
  return value.schemaVersion === 1 && typeof value.state === "string" && Array.isArray(value.facts) && Array.isArray(value.calendars) && Array.isArray(value.countyTimeZones)
    ? { schemaVersion: 1, state: value.state, facts: value.facts, calendars: value.calendars, countyTimeZones: value.countyTimeZones,
      ...(recheck?.success ? { origin: "recheck", recheck: recheck.data } : {}) } : null;
}
function parsedRule(raw: unknown): Rule | null { const parsed = ruleSchema.safeParse(raw); return parsed.success ? importedEnvelope(parsed.data) : null; }
const findingSchema = z.strictObject({ field: z.string(), finding: z.string(), spans: z.array(z.strictObject({ sourceId: z.string(), snapshotHash: z.string(), start: z.number().int().nonnegative(), end: z.number().int().nonnegative() })) });
function findings(raw: unknown): ReviewFinding[] { const parsed = z.array(findingSchema).safeParse(raw); return parsed.success ? parsed.data : []; }
async function lockedItem(db: RulesConnection, input: { itemId: string; expectedRevision: number }) {
  const row = (await db.query<Item>("SELECT * FROM rule_review_items WHERE id=$1 FOR UPDATE", [input.itemId])).rows[0];
  if (!row) return denied;
  if (row.revision !== input.expectedRevision) return { ok: false as const, code: "stale_rule" };
  if (row.state !== "pending") return { ok: false as const, code: "item_resolved" };
  return { ok: true as const, row };
}
async function candidateContext(db: RulesConnection, row: Item) {
  const context = contextOf(row.context);
  if (context) return context;
  const linked=await linkedCandidate(db,row);
  if(linked.present)return linked.row?contextOf(linked.row.context):null;
  const loaded = (await db.query<{ pack: unknown }>(`SELECT p.pack FROM state_rule_versions v JOIN state_pack_releases p ON p.id=v.pack_id
    WHERE v.rule_id=$1 AND v.version=$2`, [row.rule_id, row.version])).rows[0];
  return loaded ? contextOf(loaded.pack) : null;
}

// Findings retain the checked snapshot. An unpublished target can be edited in
// its separate candidate item; follow only the exact server-recorded identity.
async function linkedCandidate(db: RulesConnection, row: Item, lock = false): Promise<{ present: boolean; row: Item | null }> {
  const raw = row.context;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("candidateItemId" in raw)) return { present: false, row: null };
  const id = z.uuid().safeParse(raw.candidateItemId);
  if (!id.success || id.data === row.id) return { present: true, row: null };
  const original = parsedRule(row.candidate);
  if (original && (original.ruleId !== row.rule_id || original.version !== row.version || (row.content_hash !== null && row.content_hash !== ruleContentHash(original)))) return { present: true, row: null };
  const target = (await db.query<Item>(`SELECT * FROM rule_review_items WHERE id=$1 AND rule_id=$2 AND version=$3${lock ? " FOR UPDATE" : ""}`,
    [id.data, row.rule_id, row.version])).rows[0];
  const candidate = target ? parsedRule(target.candidate) : null;
  if (!target || target.cause !== "candidate" || !candidate || candidate.ruleId !== row.rule_id || candidate.version !== row.version || target.content_hash !== ruleContentHash(candidate)) return { present: true, row: null };
  return { present: true, row: target };
}

// Build a strict reviewable pack from registered permitted evidence only. The
// candidate's context remains separate from runtime authority and private intake.
async function candidatePack(db: RulesConnection, rule: Rule, context: RuleCandidateContext, release: number, now: Date): Promise<ReviewResult<{ pack: StatePack }>> {
  const references = [...ruleCitations(rule, context), ...context.calendars.flatMap(c => c.citations), ...context.countyTimeZones.flatMap(c => c.citations)];
  const sources = new Map<string, StatePack["sources"][number]>();
  for (const citation of references) {
    const evidence = await snapshotEvidence(db, citation.sourceId, citation.snapshotHash, now);
    if (!evidence.ok) return evidence;
    if (!evidence.row.normalized_text.includes(citation.quote)) return { ok: false, code: "quote_invalid" };
    const source = sources.get(citation.sourceId) ?? { sourceId: citation.sourceId, url: evidence.row.canonical_url,
      publisher: evidence.row.publisher, rights: evidence.row.rights as "public_government" | "permitted_public", permissionNotes: evidence.row.permission_notes, synthetic: false, snapshots: [] };
    if (!source.snapshots.some(s => s.hash === citation.snapshotHash)) source.snapshots.push({ text: evidence.row.normalized_text,
      hash: citation.snapshotHash, retrievedAt: iso(evidence.row.fetched_at), pages: pageNumbers(evidence.row.page_map) });
    sources.set(citation.sourceId, source);
  }
  const pack = statePackSchema.safeParse({ schemaVersion: context.schemaVersion, state: context.state, facts: context.facts,
    calendars: context.calendars, countyTimeZones: context.countyTimeZones, release, fixtureOnly: false, rules: [importedEnvelope(rule)], sources: [...sources.values()],
    coverage: { topics: [], taxes: [] }, readiness: readinessKeys.map(key => ({ key, status: "pending", reason: "Pending owner review", source: null, reviewer: null, reviewedAt: null })) });
  return pack.success ? { ok: true, pack: pack.data } : { ok: false, code: "validation" };
}

export async function editRuleCandidate(db: RulesConnection, actor: ReviewActor, input: unknown, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<ReviewResult<{ itemId: string; revision: number }>> {
  if (!isRulesOwner(actor, env)) return denied;
  const parsed = z.strictObject({ ...target, candidate: ruleSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation" };
  return reviewTransaction(db, async () => {
    const item = await lockedItem(db, parsed.data); if (!item.ok) return item;
    const { row } = item;
    const context = await candidateContext(db, row);
    if (!context || parsed.data.candidate.ruleId !== row.rule_id || parsed.data.candidate.version !== row.version) return { ok: false as const, code: "validation" };
    let candidate = importedEnvelope(parsed.data.candidate);
    const dedupeKey = `manual-edit:${row.id}:${row.revision}:${ruleContentHash(candidate)}`;
    const linked = row.cause !== "candidate" ? await linkedCandidate(db, row, true) : { present: false, row: null };
    if (linked.present && !linked.row) return { ok: false as const, code: "validation" };
    if (linked.row?.content_hash === ruleContentHash(candidate)) return { ok: true as const, itemId: linked.row.id, revision: linked.row.revision };
    if (row.cause !== "candidate") {
      const existing = (await db.query<{ id: string; revision: number }>("SELECT id,revision FROM rule_review_items WHERE dedupe_key=$1", [dedupeKey])).rows[0];
      if (existing) return { ok: true as const, itemId: existing.id, revision: existing.revision };
    }
    const stable = (await db.query<{ effective_at: unknown }>("SELECT effective_at FROM state_rules WHERE rule_id=$1", [row.rule_id])).rows[0];
    if (stable && canonicalJson(stable.effective_at) !== canonicalJson(candidate.effectiveAt)) return { ok: false as const, code: "validation" };
    const prior = (await db.query<{ content_hash: string }>("SELECT content_hash FROM state_rule_versions WHERE rule_id=$1 AND version=$2", [row.rule_id, row.version])).rows[0];
    if (prior && prior.content_hash !== ruleContentHash(candidate)) {
      // Serialize allocation across separate review items for the same stable ID.
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,38))", [row.rule_id]);
      const max = (await db.query<{ version: number }>(`SELECT max(version)::integer AS version FROM (
        SELECT version FROM state_rule_versions WHERE rule_id=$1 UNION ALL SELECT version FROM rule_review_items WHERE rule_id=$1) versions`, [row.rule_id])).rows[0].version;
      if (max >= 2_147_483_647) return { ok: false as const, code: "validation" };
      candidate = { ...candidate, version: max + 1 };
    }
    const pack = await candidatePack(db, candidate, context, 1, now); if (!pack.ok) return pack;
    const contentHash = ruleContentHash(candidate);
    if (row.candidate && row.content_hash === contentHash) return { ok: true as const, itemId: row.id, revision: row.revision };
    if (row.cause !== "candidate") {
      const created = (await db.query<{ id: string; revision: number }>(`INSERT INTO rule_review_items
        (rule_id,version,cause,dedupe_key,candidate,context,content_hash,source_diff_ids,created_at,updated_at)
        VALUES ($1,$2,'candidate',$3,$4,$5,$6,$7,$8,$8) RETURNING id,revision`,
        [row.rule_id, candidate.version, dedupeKey, JSON.stringify(candidate), JSON.stringify(context), contentHash, JSON.stringify(row.source_diff_ids), now])).rows[0];
      if (linked.present) await db.query("UPDATE rule_review_items SET context=$2,revision=revision+1,updated_at=$3 WHERE id=$1",
        [row.id, JSON.stringify({ ...(row.context as Record<string, unknown>), candidateItemId: created.id }), now]);
      return { ok: true as const, itemId: created.id, revision: created.revision };
    }
    const revision = row.revision + 1;
    await db.query(`UPDATE rule_review_items SET candidate=$2,version=$3,content_hash=$4,evidence_hash=NULL,findings='[]',revision=$5,updated_at=$6
      WHERE id=$1`, [row.id, JSON.stringify(candidate), candidate.version, contentHash, revision, now]);
    return { ok: true as const, itemId: row.id, revision };
  });
}

export async function resolveRuleReviewItem(db: RulesConnection, actor: ReviewActor, input: unknown, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<ReviewResult<{ revision: number }>> {
  if (!isRulesOwner(actor, env)) return denied;
  const parsed = disposition.safeParse(input); if (!parsed.success) return { ok: false, code: "validation" };
  return reviewTransaction(db, async () => {
    const item = await db.query<Item>("SELECT * FROM rule_review_items WHERE id=$1 FOR UPDATE", [parsed.data.itemId]);
    const row = item.rows[0];
    if (!row) {
      const correction = (await db.query<{ revision: number; state: string }>("SELECT revision,state FROM rule_corrections WHERE id=$1 FOR UPDATE", [parsed.data.itemId])).rows[0];
      if (!correction) return denied;
      if (correction.revision !== parsed.data.expectedRevision) return { ok: false as const, code: "stale_rule" };
      if (correction.state !== "pending") return { ok: false as const, code: "item_resolved" };
      await db.query(`UPDATE rule_corrections SET state=$2,disposition_reason=$3,resolved_by=$4,resolved_attribution='recorded',resolved_at=$5,revision=revision+1 WHERE id=$1`, [parsed.data.itemId, parsed.data.disposition, parsed.data.reason, actor.userId, now]);
      return { ok: true as const, revision: correction.revision + 1 };
    }
    if (row.revision !== parsed.data.expectedRevision) return { ok: false as const, code: "stale_rule" };
    if (row.state !== "pending") return { ok: false as const, code: "item_resolved" };
    if (isOperationalReviewCause(row.cause) && parsed.data.disposition!=="dismissed") return {ok:false as const,code:"invalid_transition"};
    if (!isOperationalReviewCause(row.cause) && (/check|mismatch|insufficient_evidence/.test(row.cause) || findings(row.findings).length)) {
      const linked = await linkedCandidate(db, row, true);
      if (linked.present && !linked.row) return { ok: false as const, code: "check_not_passed" };
      const selected = linked.row ?? row;
      const loaded = selected.candidate ?? (await db.query<{ envelope: unknown }>("SELECT envelope FROM state_rule_versions WHERE rule_id=$1 AND version=$2", [row.rule_id, row.version])).rows[0]?.envelope;
      const candidate = parsedRule(loaded); const context = await candidateContext(db, selected);
      if (!candidate || !context) return { ok: false as const, code: "check_not_passed" };
      const pass = await passingRuleCheck(db, candidate, context, now, { resolvingItemId: row.id });
      if (!pass.ok) return pass;
    }
    await db.query(`UPDATE rule_review_items SET state=$2,disposition_reason=$3,resolved_by=$4,resolved_attribution='recorded',resolved_at=$5,updated_at=$5,revision=revision+1 WHERE id=$1`, [row.id, parsed.data.disposition, parsed.data.reason, actor.userId, now]);
    return { ok: true as const, revision: row.revision + 1 };
  });
}

type ExportSummary = { ruleId: string; version: number; contentHash: string; evidenceHash: string; checkId: string; status: "AI-drafted"; ownerConfirmationRequired: true };
export async function exportRuleCandidate(db: RulesConnection, actor: ReviewActor, input: unknown, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<ReviewResult<{ pack: StatePack; summary: ExportSummary }>> {
  if (!isRulesOwner(actor, env)) return denied;
  const parsed = z.strictObject({ ...target, release: z.number().int().min(1).max(2_147_483_647) }).safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation" };
  return reviewTransaction(db, async () => {
    const item = await lockedItem(db, parsed.data); if (!item.ok) return item;
    const rule = parsedRule(item.row.candidate); const context = await candidateContext(db, item.row);
    if (!rule || !context) return { ok: false as const, code: "validation" };
    const contentHash = ruleContentHash(rule);
    if (item.row.content_hash !== contentHash) return { ok: false as const, code: "content_mismatch" };
    const pass = await passingRuleCheck(db, rule, context, now, { candidateItemId: item.row.id }); if (!pass.ok) return pass;
    const packed = await candidatePack(db, rule, context, parsed.data.release, now); if (!packed.ok) return packed;
    return { ok: true as const, pack: packed.pack, summary: { ruleId: rule.ruleId, version: rule.version, contentHash,
      evidenceHash: pass.evidence.evidenceHash, checkId: pass.check.id, status: "AI-drafted" as const, ownerConfirmationRequired: true as const } };
  });
}

async function evidenceViews(db: RulesConnection, rule: Rule | null, context: RuleCandidateContext | null, now: Date) {
  const views: RuleEvidenceView[] = [];
  if (!rule) return views;
  for (const citation of ruleCitations(rule, context ?? undefined)) {
    const value = await snapshotEvidence(db, citation.sourceId, citation.snapshotHash, now);
    if (value.ok) views.push({ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash,
      sourceUrl: value.row.canonical_url, publisher: value.row.publisher, quote: citation.quote, locator: citation.locator,
      retrievedAt: iso(value.row.fetched_at), current: value.current });
  }
  return views;
}
async function auditViews(db: RulesConnection, ruleId: string, version: number) {
  type CheckRow = { id: string; stage: "draft" | "check"; result: string; checked_at: Date | string; requested_model: string | null; returned_model: string | null; provider: string | null; input_tokens: number | null; output_tokens: number | null; content_hash: string; evidence_hash: string; findings: unknown };
  const checks: RuleCheckView[] = (await db.query<CheckRow>(`SELECT id,stage,result,checked_at,requested_model,returned_model,provider,input_tokens,output_tokens,content_hash,evidence_hash,findings
    FROM rule_checks WHERE rule_id=$1 AND version=$2 ORDER BY checked_at DESC,id DESC`, [ruleId, version])).rows.map(c => ({ id: c.id, stage: c.stage,
    result: c.result, checkedAt: iso(c.checked_at), requestedModel: c.requested_model, returnedModel: c.returned_model, provider: c.provider,
    inputTokens: c.input_tokens, outputTokens: c.output_tokens, contentHash: c.content_hash, evidenceHash: c.evidence_hash, findings: findings(c.findings) }));
  type EventRow = { id: string; previous_status: RuleStatusEventView["previousStatus"]; next_status: RuleStatusEventView["nextStatus"]; revision: number; reason: string; created_at: Date | string; actor_kind: string; attribution: string };
  const history: RuleStatusEventView[] = (await db.query<EventRow>(`SELECT id,previous_status,next_status,revision,reason,created_at,actor_kind,attribution FROM rule_status_events
    WHERE rule_id=$1 AND version=$2 ORDER BY revision`, [ruleId, version])).rows.map(e => ({ id: e.id, previousStatus: e.previous_status, nextStatus: e.next_status,
    revision: e.revision, reason: e.reason, createdAt: iso(e.created_at), actor: e.attribution === "erased" ? "Erased account" : e.actor_kind === "owner" ? "Owner" : e.actor_kind === "import" ? "Import" : "System" }));
  const affectedVersions = Number((await db.query<{ n: number }>("SELECT count(*)::integer AS n FROM state_rule_versions WHERE rule_id=$1", [ruleId])).rows[0].n);
  const affectedSteps = Number((await db.query<{ n: number }>("SELECT count(*)::integer AS n FROM steps WHERE source_kind='state_rule' AND source_rule_key=$1 AND source_rule_version=$2", [ruleId, String(version)])).rows[0].n);
  return { checks, history, affectedVersions, affectedSteps };
}
async function sourceDiffs(db: RulesConnection, row: Item, now: Date, currentRule: Rule | null, candidate: Rule | null, context: RuleCandidateContext | null): Promise<RuleReviewItemView["sourceDiffs"]> {
  const descriptor = z.strictObject({ sourceId: z.string(), oldHash: z.string().regex(/^[a-f0-9]{64}$/), newHash: z.string().regex(/^[a-f0-9]{64}$/) });
  const diffs: RuleReviewItemView["sourceDiffs"] = [];
  if (!Array.isArray(row.source_diff_ids)) return diffs;
  const descriptors = row.source_diff_ids.flatMap(raw => { const parsed = descriptor.safeParse(raw); return parsed.success ? [parsed.data] : []; });
  if (!descriptors.length) return diffs;
  const citations = [currentRule, candidate].flatMap(rule => rule ? ruleCitations(rule, context ?? undefined) : []);
  // Loaded dependencies also cover calendar/zone evidence not repeated in the
  // rule envelope. Their quote and locator still bind to the exact snapshot.
  const stored = (await db.query<{ source_id: string; snapshot_hash: string; quote: string; locator: unknown }>(
    "SELECT source_id,snapshot_hash,quote,locator FROM rule_version_sources WHERE rule_id=$1 AND version=$2 ORDER BY id", [row.rule_id, currentRule?.version ?? row.version])).rows;
  const locator = z.strictObject({ section: z.string(), page: z.number().int().positive().nullable() });
  for (const dependency of stored) {
    const parsed = locator.safeParse(dependency.locator);
    if (parsed.success) citations.push({ sourceId: dependency.source_id, snapshotHash: dependency.snapshot_hash, quote: dependency.quote, locator: parsed.data });
  }
  for (const pair of descriptors) {
    const before = await snapshotEvidence(db, pair.sourceId, pair.oldHash, now);
    const after = await snapshotEvidence(db, pair.sourceId, pair.newHash, now);
    const quotes = new Map<string, SourceQuoteSpan>();
    for (const [hash, evidence] of [[pair.oldHash, before], [pair.newHash, after]] as const) {
      if (!evidence.ok) continue;
      for (const citation of citations) {
        if (citation.sourceId !== pair.sourceId || citation.snapshotHash !== hash) continue;
        const range = citationRange(evidence.row.normalized_text, citation.quote, citation.locator, evidence.row.page_map);
        if (!range) continue;
        const span = { sourceId: pair.sourceId, snapshotHash: hash, quote: citation.quote, ...range };
        quotes.set(canonicalJson(span), span);
      }
    }
    diffs.push({ ...pair, oldText: before.ok ? before.row.normalized_text : null, newText: after.ok ? after.row.normalized_text : null, quotes: [...quotes.values()] });
  }
  return diffs;
}

async function loadedRuleView(db: RulesConnection, ruleId: string, version: number, now: Date): Promise<RuleReviewView | null> {
  type Loaded = { rule_id: string; version: number; envelope: unknown; content_hash: string; pack: unknown; status: RuleReviewView["status"] | null; verification_badge: RuleReviewView["verificationBadge"] | null; revision: number | null; last_verified_at: Date | string | null; confirmed_at: Date | string | null; attribution: string | null; reviewer: string | null; basis: string | null };
  const row = (await db.query<Loaded>(`SELECT v.rule_id,v.version,v.envelope,v.content_hash,r.pack,p.status,p.verification_badge,p.revision,p.last_verified_at,p.confirmed_at,p.attribution,u.name AS reviewer,p.basis
    FROM state_rule_versions v JOIN state_pack_releases r ON r.id=v.pack_id LEFT JOIN rule_status_projection p USING(rule_id,version)
    LEFT JOIN public."user" u ON u.id=p.confirmed_by WHERE v.rule_id=$1 AND v.version=$2`, [ruleId, version])).rows[0];
    if (!row) return null;
    const rule = parsedRule(row.envelope), context = contextOf(row.pack); if (!rule || !context) return null;
    const pass = await passingRuleCheck(db, rule, context, now);
    const status = row.status ?? "AI-drafted";
    return { ruleId: row.rule_id, version: row.version, contentHash: row.content_hash, rule: { ...rule, status, lastVerifiedAt: optionalIso(row.last_verified_at) },
      status, verificationBadge: row.verification_badge ?? "AI-drafted", revision: row.revision ?? 1,
      lastVerifiedAt: optionalIso(row.last_verified_at), confirmedAt: optionalIso(row.confirmed_at), reviewer: row.attribution === "erased" ? "Erased account" : row.reviewer,
      basis: row.basis, eligibleToConfirm: status !== "retired" && pass.ok, blockedReasons: status === "retired" ? ["retired_rule"] : pass.ok ? [] : [pass.code],
      currentEvidenceHash: pass.ok ? pass.evidence.evidenceHash : null, citations: await evidenceViews(db, rule, context, now), ...await auditViews(db, row.rule_id, row.version) };
}

const proposalSql = `(SELECT child.id FROM rule_review_items child WHERE child.state='pending' AND child.cause='candidate'
  AND child.context->>'origin'='recheck' AND child.context#>>'{recheck,sourceReviewItemId}'=i.id::text
  AND child.context#>>'{recheck,parentRuleId}'=i.rule_id AND child.context#>>'{recheck,parentVersion}'=i.version::text
  ORDER BY child.created_at,child.id LIMIT 1)`;

export async function ruleReviewItem(db: RulesConnection, actor: ReviewActor, itemId: string, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<RuleReviewItemView | null> {
  if (!isRulesOwner(actor, env)) throw new Error("not_found");
  if (!z.uuid().safeParse(itemId).success) return null;
  const row = (await db.query<Item & { proposal_item_id: string | null }>(`SELECT i.*,${proposalSql} AS proposal_item_id FROM rule_review_items i WHERE i.id=$1 AND i.state='pending' AND i.cause<>'initial_drafting_closed'`, [itemId])).rows[0];
  if (!row) return null;
    const linked = await linkedCandidate(db, row);
    const candidate = parsedRule(linked.present ? linked.row?.candidate : row.candidate), context = await candidateContext(db, linked.row ?? row);
    let currentRule: Rule | null = linked.present ? parsedRule(row.candidate) : null;
    if (!linked.present) {
      const recheck = !!row.context && typeof row.context === "object" && !Array.isArray(row.context) && "origin" in row.context && row.context.origin === "recheck";
      if (recheck) {
        if (context?.origin === "recheck" && context.recheck) currentRule = (await loadedRuleView(db, context.recheck.parentRuleId, context.recheck.parentVersion, now))?.rule ?? null;
      }
      else {
        const exact = await loadedRuleView(db, row.rule_id, row.version, now);
        const latest = exact ? null : (await db.query<{ version: number }>("SELECT version FROM state_rule_versions WHERE rule_id=$1 ORDER BY version DESC LIMIT 1", [row.rule_id])).rows[0];
        currentRule = exact?.rule ?? (latest ? (await loadedRuleView(db, row.rule_id, latest.version, now))?.rule ?? null : null);
      }
    }
    return { id: row.id, ruleId: row.rule_id, version: row.version, state: row.state, kind: isOperationalReviewCause(row.cause)?"operational":row.cause === "candidate" || candidate ? "candidate" : "check",
      proposalItemId: row.proposal_item_id,
      redraftRequired: row.cause === "source_changed" && !!row.context && typeof row.context === "object" && !Array.isArray(row.context) && "redraftRequired" in row.context && row.context.redraftRequired === true,
      cause: row.cause, revision: row.revision, candidate, context, currentRule, contentHash: row.content_hash, evidenceHash: row.evidence_hash,
      findings: findings(row.findings), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), dispositionReason: row.disposition_reason,
      citations: await evidenceViews(db, candidate ?? currentRule, context, now), ...await auditViews(db, row.rule_id, row.version), sourceDiffs: await sourceDiffs(db, row, now, currentRule, candidate, context) };
}

export async function ruleReviewRule(db: RulesConnection, actor: ReviewActor, target: { ruleId: string; version: number }, env: Readonly<Record<string, string | undefined>>, now = new Date()) {
  if (!isRulesOwner(actor, env)) throw new Error("not_found");
  if (!z.object({ ruleId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), version: z.number().int().positive().max(2_147_483_647) }).safeParse(target).success) return null;
  return loadedRuleView(db, target.ruleId, target.version, now);
}

export async function ruleReviewSource(db: RulesConnection, actor: ReviewActor, target: { sourceId: string; snapshotHash: string }, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<RuleReviewSourceDetail | null> {
  if (!isRulesOwner(actor, env)) throw new Error("not_found");
  if (!z.object({ sourceId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(target).success) return null;
  const { assistanceAIExclusions, isAssistanceReferenceOnly } = await import("../assistance-programs/ai-policy");
  const evidence = await snapshotEvidence(db, target.sourceId, target.snapshotHash, now);
  if (!evidence.ok) return null;
  const paragraphs = sourceParagraphs(evidence.row.normalized_text).map(({ index, text }) => ({ index, text }));
  return { ...target, text: evidence.row.normalized_text, current: evidence.current,
    referenceOnly: isAssistanceReferenceOnly(assistanceAIExclusions(), { sourceId: target.sourceId, canonicalUrl: evidence.row.canonical_url }),
    sourceUrl: evidence.row.canonical_url, publisher: evidence.row.publisher,
    retrievedAt: iso(evidence.row.fetched_at), paragraphCount: paragraphs.length, paragraphs };
}

const pageNumber = (value: number | undefined) => Number.isSafeInteger(value) && value! > 0 ? Math.min(value!, 100_000) : 1;
export async function ruleReviewOverview(db: RulesConnection, actor: ReviewActor, env: Readonly<Record<string, string | undefined>>, now = new Date(), query: RuleReviewQuery = {}): Promise<RuleReviewOverview> {
  if (!isRulesOwner(actor, env)) throw new Error("not_found");
  const { assistanceAIExclusions, isAssistanceReferenceOnly } = await import("../assistance-programs/ai-policy");
  const page = pageNumber(query.page), historyPage = pageNumber(query.historyPage), rulePage = pageNumber(query.rulePage);
  type RuleRow = { rule_id: string; version: number; status: RuleReviewView["status"] | null; verification_badge: RuleReviewView["verificationBadge"] | null; revision: number | null; last_verified_at: Date | string | null };
  const ruleRows = (await db.query<RuleRow>(`SELECT v.rule_id,v.version,p.status,p.verification_badge,p.revision,p.last_verified_at FROM state_rule_versions v
    LEFT JOIN rule_status_projection p USING(rule_id,version) ORDER BY v.rule_id,v.version DESC LIMIT 26 OFFSET $1`,[(rulePage-1)*25])).rows;
  const rules = ruleRows.slice(0,25).map(row => ({ ruleId: row.rule_id, version: row.version,
      status: row.status ?? "AI-drafted" as const, verificationBadge: row.verification_badge ?? "AI-drafted" as const, revision: row.revision ?? 1, lastVerifiedAt: optionalIso(row.last_verified_at) }));
  async function summaries(closed: boolean, currentPage: number) {
    const values: unknown[] = [];
    const where = ["i.cause<>'initial_drafting_closed'", closed ? "i.state IN ('resolved','dismissed')" : "i.state='pending'"];
    for (const [expression, value] of [["coalesce(i.context->>'state',i.candidate#>>'{scope,state}',split_part(i.rule_id,'.',1))", query.state], ["i.cause", query.cause], ["i.state", query.status]] as const) {
      if (value) { values.push(value); where.push(`${expression}=$${values.length}`); }
    }
    values.push((currentPage - 1) * 25);
    type SummaryRow = Pick<Item, "id" | "rule_id" | "version" | "state" | "cause" | "revision" | "created_at" | "updated_at" | "disposition_reason"> & { region_state: string; redraft_required: boolean; proposal_item_id: string | null };
    const rows = (await db.query<SummaryRow>(`SELECT i.id,i.rule_id,i.version,i.state,i.cause,i.revision,i.created_at,i.updated_at,i.disposition_reason,
      coalesce(i.context->>'state',i.candidate#>>'{scope,state}',split_part(i.rule_id,'.',1)) AS region_state,
      (i.cause='source_changed' AND i.context->>'redraftRequired'='true') AS redraft_required,${proposalSql} AS proposal_item_id
      FROM rule_review_items i WHERE ${where.join(" AND ")} ORDER BY i.created_at,i.id LIMIT 26 OFFSET $${values.length}`, values)).rows;
    const items: RuleReviewSummary[] = rows.slice(0, 25).map(row => ({ id: row.id, ruleId: row.rule_id, version: row.version, state: row.state, cause: row.cause,
      kind: isOperationalReviewCause(row.cause) ? "operational" : row.cause === "candidate" ? "candidate" : "check", revision: row.revision, regionState: row.region_state,
      createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), dispositionReason: row.disposition_reason, redraftRequired: row.redraft_required === true, proposalItemId: row.proposal_item_id }));
    return { items, hasMore: rows.length > 25 };
  }
  const pending = await summaries(false, page), history = await summaries(true, historyPage), queue = pending.items;
  type Correction = { id: string; rule_id: string; version: number; submitter_role: string | null; category: string; field: string | null; suggested_value: unknown; source_id: string | null; locator: unknown; state: string; revision: number; created_at: Date | string; disposition_reason: string | null };
  const corrections: RuleCorrectionView[] = (await db.query<Correction>(`SELECT c.id,c.rule_id,c.version,c.submitter_role,c.category,c.field,c.suggested_value,c.source_id,c.locator,c.state,c.revision,c.created_at,c.disposition_reason
    FROM rule_corrections c ORDER BY CASE WHEN c.state='pending' THEN 0 ELSE 1 END,c.created_at,c.id`)).rows.map(c => ({ id: c.id, ruleId: c.rule_id, version: c.version,
    submitterRole: c.submitter_role, category: c.category,
    field: c.field, suggestedValue: c.suggested_value, sourceId: c.source_id, locator: c.locator, state: c.state, revision: c.revision, createdAt: iso(c.created_at), dispositionReason: c.disposition_reason }));
  const sources: RuleReviewOverview["sources"] = [];
  const exclusions = assistanceAIExclusions();
  // Inventory reads metadata only. Paragraph bounds are computed after explicit
  // source selection and are revalidated by the draft command before billing.
  const available = (await db.query<{ source_id: string; canonical_url: string; hash: string; interval_days: number; last_success_at: Date | string; next_due_at: Date | string }>(`SELECT s.source_id,s.canonical_url,p.hash,s.interval_days,s.last_success_at,s.next_due_at
    FROM rule_sources s JOIN LATERAL (SELECT snapshot_hash FROM rule_source_observations WHERE source_id=s.source_id AND status='success' ORDER BY retrieved_at DESC,id DESC LIMIT 1) latest ON true
    JOIN rule_source_snapshots p ON p.source_id=s.source_id AND p.hash=latest.snapshot_hash
    WHERE s.rights IN ('public_government','permitted_public') AND s.health='healthy' AND s.last_success_at<=$1 ORDER BY p.fetched_at DESC,s.source_id`, [now])).rows;
  for (const source of available) {
    if (isAssistanceReferenceOnly(exclusions, { sourceId: source.source_id, canonicalUrl: source.canonical_url })) continue;
    if (sourceCheckWindow({ intervalDays: source.interval_days, lastSuccessAt: source.last_success_at, nextDueAt: source.next_due_at }, now).overdue) continue;
    sources.push({ sourceId: source.source_id, snapshotHash: source.hash, paragraphCount: null });
    if(sources.length===30)break;
  }
  type Job = { id: string; job_type: string; state: string; attempts: number; error_code: string | null; created_at: Date | string; reserved_cost_micros: string | number; actual_cost_micros: string | number | null; settled_at: Date | string | null };
  const jobs = (await db.query<Job>(`SELECT j.id,j.job_type,j.state,j.attempts,j.error_code,j.created_at,u.reserved_cost_micros,u.actual_cost_micros,u.settled_at
    FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE u.provider='rule_ai' ORDER BY j.created_at DESC,j.id`)).rows.map(j => ({ id: j.id, stage: j.job_type,
    state: j.state, attempts: j.attempts, code: j.error_code, createdAt: iso(j.created_at), reservedCostMicros: Number(j.reserved_cost_micros), actualCostMicros: j.actual_cost_micros === null ? null : Number(j.actual_cost_micros), settled: j.settled_at !== null }));
  const period = now.toISOString().slice(0, 7);
  const usage = (await db.query<{ budget_bucket: string; used: string }>(`SELECT budget_bucket,sum(CASE WHEN settled_at IS NULL THEN reserved_cost_micros ELSE coalesce(actual_cost_micros,reserved_cost_micros) END)::text AS used
    FROM rule_usage WHERE provider='rule_ai' AND ((budget_bucket='initial' AND period='lifetime') OR (budget_bucket='monthly' AND period=$1)) GROUP BY budget_bucket`, [period])).rows;
  const initial = ruleAIAvailability(env, "initial"), monthly = ruleAIAvailability(env, "monthly");
  const privacyPaused = (await db.query<{ paused: boolean }>("SELECT EXISTS(SELECT 1 FROM rule_review_items WHERE cause='privacy_evidence' AND state='pending') AS paused")).rows[0].paused;
  const closedStates = (await db.query<{ state: string }>("SELECT DISTINCT context->>'state' AS state FROM rule_review_items WHERE cause='initial_drafting_closed' AND state='resolved' AND context->>'state' IN ('PA','MD','NC')")).rows.map(row => row.state);
  return { rules, queue, history: history.items, pagination: { page, historyPage, hasMore: pending.hasMore, historyHasMore: history.hasMore, rulePage, rulesHasMore:ruleRows.length>25 }, corrections, sources, jobs, budgets: { initial: { capMicros: initial.budgetMicros, usedMicros: Number(usage.find(u => u.budget_bucket === "initial")?.used ?? 0),closedStates },
    monthly: { capMicros: monthly.budgetMicros, usedMicros: Number(usage.find(u => u.budget_bucket === "monthly")?.used ?? 0), period } },
    live: { enabled: !privacyPaused && (initial.enabled || monthly.enabled), path: initial.path, disabledReasons: [...new Set([...(initial.enabled || monthly.enabled ? [] : monthly.disabledReasons), ...(privacyPaused ? ["privacy_evidence"] : []), ...initial.warnings])] } };
}
