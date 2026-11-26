import { logEvent } from "../log";
import { z } from "zod";
import { ruleContentHash, ruleSchema, type Rule, type StatePack } from "./model";
import { evidenceForRule, evidenceDigest, validateRuleDateEvidence } from "./review-evidence";
import { operationalReviewCauses } from "./review-policy";
import type { RulesConnection } from "./persistence";
import type { ReviewActor, ReviewResult, RuleCandidateContext, RuleStatus } from "./review-types";

const targetShape = { ruleId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), version: z.number().int().min(1).max(2_147_483_647), expectedRevision: z.number().int().positive() };
const reason = z.string().trim().min(1).max(2000);
export function isRulesOwner(actor: ReviewActor, env: Readonly<Record<string, string | undefined>>) {
  const expected = env.RULES_ADMIN_EMAIL?.trim().toLowerCase();
  return !!expected && z.email().safeParse(expected).success && !!actor.userId && actor.email.trim().toLowerCase() === expected;
}
export async function reviewTransaction<T>(db: RulesConnection, work: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='30s'");
    const value = await work(); await db.query("COMMIT"); return value;
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}

// Also handles an older compatible importer creating a new version after 0023.
// Replay adds neither authority nor a new revision to an existing projection.
export async function seedImportedRuleStatuses(db: RulesConnection) {
  if (!(await db.query<{ installed: string | null }>("SELECT to_regclass('public.rule_status_projection')::text AS installed")).rows[0]?.installed) return;
  await db.query(`INSERT INTO rule_status_projection (rule_id,version,status,verification_badge,revision,content_hash)
    SELECT rule_id,version,'AI-drafted','AI-drafted',1,content_hash FROM state_rule_versions WHERE origin='import'
    ON CONFLICT (rule_id,version) DO NOTHING`);
  await db.query(`INSERT INTO rule_status_events (rule_id,version,previous_status,next_status,actor_kind,attribution,reason,revision,content_hash)
    SELECT p.rule_id,p.version,NULL,'AI-drafted','import','not_recorded','Imported draft; independent check pending',1,v.content_hash
    FROM rule_status_projection p JOIN state_rule_versions v USING(rule_id,version) WHERE v.origin='import' AND NOT EXISTS (SELECT 1 FROM rule_status_events e WHERE e.rule_id=p.rule_id AND e.version=p.version)
    ON CONFLICT (rule_id,version,revision) DO NOTHING`);
}

type Projection = { rule_id: string; version: number; status: RuleStatus; verification_badge: "AI-drafted" | "Confirmed"; revision: number };
type Check = { id: string; result: string; evidence_hash: string; content_hash: string; findings: unknown; checked_at: Date | string };
async function lockedRule(db: RulesConnection, target: { ruleId: string; version: number; expectedRevision: number }) {
  await seedImportedRuleStatuses(db);
  const row = (await db.query<Projection & { envelope: unknown; content_hash: string; pack: RuleCandidateContext }>(`SELECT p.*,v.envelope,v.content_hash,r.pack
    FROM rule_status_projection p JOIN state_rule_versions v USING(rule_id,version)
    JOIN state_pack_releases r ON r.id=v.pack_id WHERE p.rule_id=$1 AND p.version=$2 FOR UPDATE OF p`, [target.ruleId, target.version])).rows[0];
  if (!row) return { ok: false as const, code: "not_found" };
  if (Number(row.revision) !== target.expectedRevision) return { ok: false as const, code: "stale_rule" };
  const rule = ruleSchema.parse(row.envelope);
  if (row.content_hash !== ruleContentHash(rule)) return { ok: false as const, code: "content_mismatch" };
  return { ok: true as const, row, rule, context: row.pack };
}

export type RuleCheckReadContext = {
  calendarWarnings: ReadonlySet<string>;
  needsRecheckAfter: ReadonlyMap<string, Date>;
};
// Request-scoped batch only: never cache authority across requests/transactions.
export async function createRuleCheckReadContext(db: RulesConnection, packs?: Pick<StatePack,"calendars">[]): Promise<RuleCheckReadContext> {
  const { importedRuleWarnings } = await import("./packs");
  const warnings=await importedRuleWarnings(db,packs);
  const fences=(await db.query<{rule_id:string;version:number;created_at:Date|string}>(`SELECT DISTINCT ON(rule_id,version) rule_id,version,created_at
    FROM rule_status_events WHERE next_status='needs-re-check' ORDER BY rule_id,version,revision DESC`)).rows;
  return {calendarWarnings:new Set(warnings.map(w=>`${w.ruleId}:${w.version}`)),needsRecheckAfter:new Map(fences.map(f=>[`${f.rule_id}:${f.version}`,new Date(f.created_at)]))};
}

export async function passingRuleCheck(db: RulesConnection, rule: Rule, context: RuleCandidateContext, now = new Date(), options: { candidateItemId?: string; resolvingItemId?: string } = {}, readContext?: RuleCheckReadContext) {
  const contentHash = ruleContentHash(rule);
  const check = (await db.query<Check>(`SELECT id,result,evidence_hash,content_hash,findings,checked_at FROM rule_checks
    WHERE rule_id=$1 AND version=$2 AND stage='check' AND content_hash=$3 ORDER BY checked_at DESC,id DESC LIMIT 1`, [rule.ruleId, rule.version, contentHash])).rows[0];
  if (!check || check.result !== "pass" || !Array.isArray(check.findings) || check.findings.length) return { ok: false as const, code: "check_not_passed" };
  const batch=readContext??await createRuleCheckReadContext(db);
  const key=`${rule.ruleId}:${rule.version}`;
  const fence=batch.needsRecheckAfter.get(key);
  if(fence&&new Date(check.checked_at).getTime()<=fence.getTime())return {ok:false as const,code:"stale_check"};
  const evidence = await evidenceForRule(db, rule, context, now);
  if (!evidence.ok) return evidence;
  if (!validateRuleDateEvidence(rule,evidence.sections.map(s=>s.text))) return {ok:false as const,code:"dates_missing"};
  if (check.evidence_hash !== evidence.evidenceHash) return { ok: false as const, code: "stale_check" };
  if (["period", "fee", "tax"].includes(rule.effect.kind) && !rule.effectiveFrom) return { ok: false as const, code: "dates_missing" };
  // A fresh source check cannot clear an imported calendar dependency warning.
  if (batch.calendarWarnings.has(key)) return { ok: false as const, code: "unresolved_finding" };
  // A fresh pass authorizes an owner's disposition of this one finding.
  // Other findings remain pending and still block publication/confirmation;
  // making them prerequisites for each other would create a resolution cycle.
  const conflicts = options.resolvingItemId ? [] : (await db.query(`SELECT id FROM rule_review_items WHERE rule_id=$1 AND version=$2 AND state='pending'
    AND cause<>'candidate' AND NOT(cause=ANY($4::text[]))
    AND (content_hash IS NULL OR content_hash=$3 OR ($5::text IS NOT NULL AND context->>'candidateItemId'=$5)) LIMIT 1`,
    [rule.ruleId, rule.version, contentHash, [...operationalReviewCauses], options.candidateItemId ?? null])).rows;
  if (conflicts.length) return { ok: false as const, code: "unresolved_finding" };
  return { ok: true as const, check, evidence };
}

async function appendStatus(db: RulesConnection, actor: ReviewActor, row: Projection, next: RuleStatus, basis: string, checkId: string | null, contentHash: string, evidenceHash: string | null, now: Date) {
  const revision = Number(row.revision) + 1;
  await db.query(`INSERT INTO rule_status_events
    (rule_id,version,previous_status,next_status,actor_kind,actor_id,attribution,reason,content_hash,evidence_hash,check_hash,revision,created_at)
    VALUES ($1,$2,$3,$4,'owner',$5,'recorded',$6,$7,$8,$9,$10,$11)`,
  [row.rule_id, row.version, row.status, next, actor.userId, basis, contentHash, evidenceHash, checkId ? evidenceDigest({ checkId }) : null, revision, now]);
  await db.query(`UPDATE rule_status_projection SET status=$3,revision=$4,
    verification_badge=CASE WHEN $3='Confirmed' THEN 'Confirmed' WHEN $3='AI-drafted' THEN 'AI-drafted' ELSE verification_badge END,
    last_check_id=coalesce($5,last_check_id),evidence_hash=coalesce($6,evidence_hash),content_hash=$7
    WHERE rule_id=$1 AND version=$2`, [row.rule_id, row.version, next, revision, checkId, evidenceHash, contentHash]);
  logEvent({event:"rules.status_changed",msg:"",ruleId:row.rule_id,ruleVersion:row.version,revision,contentHash,evidenceHash:evidenceHash??undefined});
  return revision;
}

export async function confirmRule(db: RulesConnection, actor: ReviewActor, input: unknown, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<ReviewResult<{ revision: number }>> {
  if (!isRulesOwner(actor, env)) return { ok: false, code: "not_found" };
  const parsed = z.strictObject({ ...targetShape, basis: reason }).safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation" };
  return reviewTransaction(db, async () => {
    const loaded = await lockedRule(db, parsed.data);
    if (!loaded.ok) return loaded;
    if (loaded.row.status === "retired") return { ok: false as const, code: "retired_rule" };
    const pass = await passingRuleCheck(db, loaded.rule, loaded.context, now);
    if (!pass.ok) return pass;
    const revision = await appendStatus(db, actor, loaded.row, "Confirmed", parsed.data.basis, pass.check.id, loaded.row.content_hash, pass.evidence.evidenceHash, now);
    await db.query(`UPDATE rule_status_projection SET confirmed_by=$3,attribution='recorded',confirmed_at=$4,basis=$5,last_verified_at=$6
      WHERE rule_id=$1 AND version=$2`, [loaded.rule.ruleId, loaded.rule.version, actor.userId, now, parsed.data.basis, pass.evidence.lastVerifiedAt]);
    return { ok: true as const, revision };
  });
}

export async function setRuleStatus(db: RulesConnection, actor: ReviewActor, input: unknown, env: Readonly<Record<string, string | undefined>>, now = new Date()): Promise<ReviewResult<{ revision: number }>> {
  if (!isRulesOwner(actor, env)) return { ok: false, code: "not_found" };
  const parsed = z.strictObject({ ...targetShape, action: z.enum(["needs-re-check", "restore-draft", "retire"]), reason,
    replacementRuleId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation" };
  return reviewTransaction(db, async () => {
    const loaded = await lockedRule(db, parsed.data);
    if (!loaded.ok) return loaded;
    if (loaded.row.status === "retired") return { ok: false as const, code: "retired_rule" };
    const next = parsed.data.action === "retire" ? "retired" : parsed.data.action === "restore-draft" ? "AI-drafted" : "needs-re-check";
    if (next === loaded.row.status || (next === "AI-drafted" && loaded.row.status !== "needs-re-check")) return { ok: false as const, code: "invalid_transition" };
    let checkId: string | null = null, evidenceHash: string | null = null;
    if (next === "AI-drafted") {
      const pass = await passingRuleCheck(db, loaded.rule, loaded.context, now);
      if (!pass.ok) return pass;
      checkId = pass.check.id; evidenceHash = pass.evidence.evidenceHash;
    }
    const revision = await appendStatus(db, actor, loaded.row, next, parsed.data.replacementRuleId ? `${parsed.data.reason} Replacement: ${parsed.data.replacementRuleId}` : parsed.data.reason, checkId, loaded.row.content_hash, evidenceHash, now);
    return { ok: true as const, revision };
  });
}

export { editRuleCandidate, resolveRuleReviewItem, exportRuleCandidate, ruleReviewOverview, ruleReviewItem, ruleReviewRule, ruleReviewSource } from "./review-queue";
