import "server-only";
import type { RulesConnection } from "./persistence";
import { seedImportedRuleStatuses } from "./review";
import { evidenceDigest } from "./review-evidence";
import { createRetargetCandidate, type CandidateRef } from "./source-retarget";

export type SourceChange = { sourceId: string; oldHash: string; newHash: string; jobId: string; now: Date };
type Dependent = { rule_id: string; version: number; status: string; revision: number; content_hash: string; envelope: unknown };
export type AffectedRule = { ruleId: string; version: number; revision: number; reviewItemId: string };

async function lockedDependents(db: RulesConnection, sourceId: string) {
  await seedImportedRuleStatuses(db);
  return (await db.query<Dependent>(`SELECT p.rule_id,p.version,p.status,p.revision,v.content_hash,v.envelope
    FROM rule_status_projection p JOIN state_rule_versions v USING(rule_id,version)
    WHERE EXISTS (SELECT 1 FROM rule_version_sources d WHERE d.rule_id=p.rule_id AND d.version=p.version AND d.source_id=$1)
    ORDER BY p.rule_id,p.version FOR UPDATE OF p`, [sourceId])).rows;
}
async function fenceRule(db: RulesConnection, row: Dependent, reason: string, now: Date) {
  const revision = Number(row.revision) + 1;
  await db.query(`INSERT INTO rule_status_events
    (rule_id,version,previous_status,next_status,actor_kind,attribution,reason,content_hash,revision,created_at)
    VALUES($1,$2,$3,'needs-re-check','system','not_recorded',$4,$5,$6,$7)`,
  [row.rule_id, row.version, row.status, reason, row.content_hash, revision, now]);
  await db.query("UPDATE rule_status_projection SET status='needs-re-check',revision=$3 WHERE rule_id=$1 AND version=$2", [row.rule_id, row.version, revision]);
  return revision;
}

// Deadline identity is independent of a successful later recovery. Repeating
// the same scan cannot refresh a fence or erase an owner's verification badge.
export async function recordSourceOverdue(db: RulesConnection, sourceId: string, deadline: Date, now: Date) {
  let affected = 0, retired = 0;
  if (!Number.isFinite(deadline.getTime()) || now <= deadline) return { affected, retired };
  for (const row of await lockedDependents(db, sourceId)) {
    const inserted = await db.query<{ id: string }>(`INSERT INTO rule_review_items
      (rule_id,version,cause,dedupe_key,candidate,context,content_hash,created_at,updated_at)
      VALUES($1,$2,'source_overdue',$3,$4,$5,$6,$7,$7) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
    [row.rule_id, row.version, `source-overdue:${sourceId}:${deadline.toISOString()}:${row.rule_id}:${row.version}`, JSON.stringify(row.envelope),
      JSON.stringify({ loadedRuleId: row.rule_id, loadedVersion: row.version, sourceId, deadline: deadline.toISOString(), retired: row.status === "retired" }), row.content_hash, now]);
    if (!inserted.rows.length) continue;
    if (row.status === "retired") { retired++; continue; }
    await fenceRule(db, row, "A required public source check is overdue", now); affected++;
  }
  return { affected, retired };
}

// Caller owns the ingestion transaction and source row. Never starts a nested
// transaction or performs provider work while holding these SQL locks.
export async function invalidateSourceChange(db: RulesConnection, change: SourceChange) {
  const affected: AffectedRule[] = [];
  const candidates: CandidateRef[] = [];
  let retired = 0;
  if (change.oldHash === change.newHash) return { affected, retired, candidates };
  const dependents = await lockedDependents(db, change.sourceId);
  for (const row of dependents) {
    const transitionKey = evidenceDigest({ jobId: change.jobId, sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash });
    const inserted = await db.query<{ id: string }>(`INSERT INTO rule_review_items
      (rule_id,version,cause,dedupe_key,candidate,context,content_hash,source_diff_ids,created_at,updated_at)
      VALUES($1,$2,'source_changed',$3,$4,$5,$6,$7,$8,$8) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
    [row.rule_id, row.version, `source-change:${transitionKey}:${row.rule_id}:${row.version}`, JSON.stringify(row.envelope),
      JSON.stringify({ loadedRuleId: row.rule_id, loadedVersion: row.version, sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash, retired: row.status === "retired" }), row.content_hash,
      JSON.stringify([{ sourceId: change.sourceId, oldHash: change.oldHash, newHash: change.newHash }]), change.now]);
    if (!inserted.rows.length) continue;
    if (row.status === "retired") { retired++; continue; }
    const revision = await fenceRule(db, row, "A dependent public source changed", change.now);
    const parent = { ruleId: row.rule_id, version: row.version, revision, reviewItemId: inserted.rows[0].id };
    affected.push(parent);
    const candidate = await createRetargetCandidate(db, parent, change);
    if (candidate) candidates.push(candidate);
    else await db.query("UPDATE rule_review_items SET context=context || '{\"redraftRequired\":true}'::jsonb WHERE id=$1", [parent.reviewItemId]);
  }
  return { affected, retired, candidates };
}
