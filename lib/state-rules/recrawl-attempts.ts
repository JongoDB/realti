import { randomUUID } from "node:crypto";
import { expireIngestionLeases, uncertainIngestionCooldownMs } from "./jobs";
import { ingestionTransaction, type RulesConnection } from "./persistence";

type Cursor = { schemaVersion: 1; calls: number; lastKey: string | null; retryAt: string | null; uncertain: boolean; leaseToken: string | null };
type Parent = { id: string; state: string; attempts: number; cursor: string; lease_until: Date | null };
type Child = { state: string; error_code: string | null; started_at: Date | null; finished_at: Date | null; lease_until: Date | null; settled_at: Date | null; usage_id: string | null };
export type RecrawlAttempt = { id: string; cursor: Cursor; attempts: number; key: string };
const deferred = new Set(["rate_limited", "concurrency_limited", "crawl_delay", "ingestion_busy", "budget_exhausted", "billing_cooldown", "billing_or_job_pending", "stale_source", "live_disabled"]);
const retryable = new Set(["provider_http_429", "provider_unavailable", "preflight_timeout", "robots_unavailable", "lease_expired"]);

function parseCursor(raw: string): Cursor {
  const value = JSON.parse(raw);
  if (value?.schemaVersion !== 1 || !Number.isInteger(value.calls) || value.calls < 0 || !(value.lastKey === null || typeof value.lastKey === "string") || !(value.retryAt === null || typeof value.retryAt === "string")) throw new Error("invalid_recrawl_attempt");
  return { ...value, uncertain: value.uncertain === true };
}
async function lastChild(db: RulesConnection, key: string | null) {
  if (!key) return null;
  return (await db.query<Child>(`SELECT j.state,j.error_code,j.started_at,j.finished_at,j.lease_until,u.id AS usage_id,u.settled_at
    FROM rule_jobs j LEFT JOIN rule_usage u ON u.job_id=j.id WHERE j.job_type='ingest' AND j.idempotency_key=$1`, [key])).rows[0] ?? null;
}
function classify(attempts: number, child: Child | null, code: string | null, now: Date) {
  if (child?.state === "succeeded") return { state: "succeeded", attempts, retryAt: null, uncertain: false, code: null };
  if (!child || deferred.has(code ?? child.error_code ?? "")) return { state: "postponed", attempts: Math.max(0, attempts - 1), retryAt: new Date(now.getTime() + 60_000).toISOString(), uncertain: false, code };
  const unknown = child.usage_id !== null && child.settled_at === null;
  if (unknown && retryable.has(code ?? child.error_code ?? "")) {
    const finished = new Date(child.finished_at ?? child.lease_until ?? now);
    return { state: attempts >= 3 ? "failed" : "postponed", attempts, retryAt: new Date(finished.getTime() + uncertainIngestionCooldownMs).toISOString(), uncertain: true, code: code ?? child.error_code ?? "billing_unsettled" };
  }
  if (retryable.has(code ?? child.error_code ?? "") && attempts < 3) return {
    state: "postponed", attempts, retryAt: new Date(now.getTime() + 60_000 * 2 ** Math.max(0, attempts - 1)).toISOString(), uncertain: false, code: code ?? child.error_code,
  };
  return { state: "failed", attempts, retryAt: null, uncertain: false, code: code ?? child.error_code ?? "attempt_failed" };
}

export async function beginRecrawlAttempt(db: RulesConnection, sourceId: string, scheduledDate: string, now: Date): Promise<RecrawlAttempt | null> {
  return ingestionTransaction(db, async () => {
    // A new check date does not waive a permanent provider/rights/validation
    // disposition. Only a later successful owner recovery releases that fence.
    const blocked = await db.query(`SELECT j.id FROM rule_jobs j JOIN rule_sources s USING(source_id)
      WHERE j.job_type='rule_source_recrawl' AND j.source_id=$1 AND j.state='failed'
      AND NOT(coalesce(j.error_code,'attempt_failed')=ANY($2::text[]))
      AND (s.last_success_at IS NULL OR s.last_success_at<=coalesce(j.finished_at,j.created_at)) LIMIT 1`,
      [sourceId, [...retryable, ...deferred]]);
    if (blocked.rows.length) return null;
    const logicalKey = `${sourceId}:${scheduledDate}`;
    const initial: Cursor = { schemaVersion: 1, calls: 0, lastKey: null, retryAt: null, uncertain: false, leaseToken: null };
    await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,cursor,created_at) VALUES('rule_source_recrawl',$1,$2,'pending',$3,$4) ON CONFLICT(job_type,idempotency_key) DO NOTHING", [logicalKey, sourceId, JSON.stringify(initial), now]);
    const row = (await db.query<Parent>("SELECT id,state,attempts,cursor,lease_until FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1 FOR UPDATE", [logicalKey])).rows[0];
    let cursor = parseCursor(row.cursor);
    let attempts = Number(row.attempts);
    if (row.state === "succeeded" || row.state === "failed") return null;
    if (row.state === "leased" && row.lease_until && new Date(row.lease_until) > now) return null;
    await expireIngestionLeases(db, sourceId, now);
    const child = await lastChild(db, cursor.lastKey);
    if (row.state === "leased" || cursor.uncertain && child?.settled_at) {
      const recovered = classify(attempts, child, child?.error_code ?? null, now);
      attempts = recovered.attempts;
      cursor = { ...cursor, retryAt: recovered.retryAt, uncertain: recovered.uncertain, leaseToken: null };
      await db.query("UPDATE rule_jobs SET state=$2,attempts=$3,cursor=$4,error_code=$5,lease_until=NULL WHERE id=$1", [row.id, recovered.state, attempts, JSON.stringify(cursor), recovered.code]);
      if (recovered.state === "succeeded" || recovered.state === "failed") return null;
    }
    if (cursor.retryAt && new Date(cursor.retryAt) > now) return null;
    if (attempts >= 3) return null;
    const key = `recrawl:${logicalKey}:call:${cursor.calls + 1}`;
    const next: Cursor = { ...cursor, calls: cursor.calls + 1, lastKey: key,
      retryAt: new Date(now.getTime() + 180_000 + uncertainIngestionCooldownMs).toISOString(), uncertain: true, leaseToken: randomUUID() };
    await db.query("UPDATE rule_jobs SET state='leased',attempts=$2,cursor=$3,started_at=$4,lease_until=$5,error_code=NULL,finished_at=NULL WHERE id=$1", [row.id, attempts + 1, JSON.stringify(next), now, new Date(now.getTime() + 180_000)]);
    return { id: row.id, cursor: next, attempts: attempts + 1, key };
  });
}

export async function finishRecrawlAttempt(db: RulesConnection, attempt: RecrawlAttempt, code: string | null, now: Date) {
  return ingestionTransaction(db, async () => {
    const row = (await db.query<{ cursor: string; state: string }>("SELECT cursor,state FROM rule_jobs WHERE id=$1 FOR UPDATE", [attempt.id])).rows[0];
    if (!row || row.state !== "leased" || row.cursor !== JSON.stringify(attempt.cursor)) return false;
    const child = await lastChild(db, attempt.key);
    const outcome = classify(attempt.attempts, child, code, now);
    const next = { ...attempt.cursor, retryAt: outcome.retryAt, uncertain: outcome.uncertain, leaseToken: null };
    await db.query("UPDATE rule_jobs SET state=$2,attempts=$3,cursor=$4,error_code=$5,finished_at=$6,lease_until=NULL WHERE id=$1", [attempt.id, outcome.state, outcome.attempts, JSON.stringify(next), outcome.code, now]);
    return true;
  });
}
