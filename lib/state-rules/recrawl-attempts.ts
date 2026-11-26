import { randomUUID } from "node:crypto";
import { expireIngestionLeases, uncertainIngestionCooldownMs } from "./jobs";
import { ingestionTransaction, type RulesConnection } from "./persistence";

type Cursor = {
  schemaVersion: 1; calls: number; lastKey: string | null; retryAt: string | null;
  plannedRetryAt: string | null; uncertain: boolean; leaseToken: string | null;
  scheduledDate: string; retryDay: string; dayKey: string; dayAttempts: number; backoffStep: number;
  firstAttemptDay: string | null; consecutiveFailures: number;
};
type Parent = { id: string; state: string; attempts: number; cursor: string; lease_until: Date | null };
type Child = { state: string; error_code: string | null; started_at: Date | null; finished_at: Date | null; lease_until: Date | null; settled_at: Date | null; usage_id: string | null };
export type RecrawlAttempt = { sourceId: string; id: string; rootId: string; rootAttempts: number; cursor: Cursor; attempts: number; key: string };
const deferred = new Set(["rate_limited", "concurrency_limited", "crawl_delay", "ingestion_busy", "budget_exhausted", "billing_cooldown", "billing_or_job_pending", "stale_source", "live_disabled", "provider_account_unavailable", "provider_service_unavailable", "provider_http_429"]);
const retryable = new Set(["provider_unavailable", "source_http_429", "source_http_5xx", "source_error_page", "preflight_timeout", "robots_unavailable", "lease_expired", "request_timeout", "ingestion_failed", "lease_lost"]);
const retryDays = [1, 2, 4, 7] as const;
const dayOf = (now: Date) => now.toISOString().slice(0, 10);
function afterDays(day: string, count: number) { const value = new Date(day + "T00:00:00Z"); value.setUTCDate(value.getUTCDate() + count); return value; }
function initialCursor(logicalKey: string, scheduledDate: string): Cursor {
  return { schemaVersion: 1, calls: 0, lastKey: null, retryAt: null, plannedRetryAt: null, uncertain: false, leaseToken: null,
    scheduledDate, retryDay: scheduledDate, dayKey: logicalKey, dayAttempts: 0, backoffStep: 0, firstAttemptDay: null, consecutiveFailures: 0 };
}
function parseCursor(raw: string, logicalKey: string, scheduledDate: string, attempts: number): Cursor {
  const value = JSON.parse(raw);
  if (value?.schemaVersion !== 1 || !Number.isInteger(value.calls) || value.calls < 0 || !(value.lastKey === null || typeof value.lastKey === "string") || !(value.retryAt === null || typeof value.retryAt === "string")) throw new Error("invalid_recrawl_attempt");
  return { ...initialCursor(logicalKey, scheduledDate), ...value, dayAttempts: value.dayAttempts ?? attempts, uncertain: value.uncertain === true,
    firstAttemptDay: value.firstAttemptDay === undefined ? attempts > 0 || value.backoffStep > 0 ? scheduledDate : null : value.firstAttemptDay };
}
async function lastChild(db: RulesConnection, key: string | null) {
  if (!key) return null;
  return (await db.query<Child>(`SELECT j.state,j.error_code,j.started_at,j.finished_at,j.lease_until,u.id AS usage_id,u.settled_at
    FROM rule_jobs j LEFT JOIN rule_usage u ON u.job_id=j.id WHERE j.job_type='ingest' AND j.idempotency_key=$1`, [key])).rows[0] ?? null;
}
// The ingestion ledger counts actual source failures across annual/day roots,
// including uncertain billing. Admission/account deferrals never enter it.
// Settlement changes finished_at, never the immutable start/creation timestamp.
async function consecutiveTransientFailures(db: RulesConnection, sourceId: string) {
  const row = (await db.query<{ failures: number }>(`SELECT count(*)::integer AS failures FROM (
    SELECT 1 FROM rule_jobs j JOIN rule_sources s USING(source_id)
    WHERE j.job_type='ingest' AND j.source_id=$1 AND j.state IN ('failed','uncertain','postponed')
      AND j.error_code=ANY($2::text[])
      AND (s.last_success_at IS NULL OR coalesce(j.started_at,j.created_at)>=s.last_success_at)
    LIMIT 8) failures`, [sourceId, [...retryable]])).rows[0];
  return Number(row.failures);
}
// No provider work or new reservation occurs here. Retain all old usage rows.
async function clearSourceRecrawlBackoff(db: RulesConnection, sourceId: string, now: Date) {
  await db.query("UPDATE rule_jobs SET state='succeeded',error_code='source_recovered',lease_until=NULL,finished_at=$2 WHERE job_type='rule_source_recrawl' AND source_id=$1 AND state IN ('pending','postponed')", [sourceId, now]);
}
async function complete(db: RulesConnection, attempt: RecrawlAttempt, child: Child | null, code: string | null, now: Date) {
  const next = { ...attempt.cursor, leaseToken: null, consecutiveFailures: await consecutiveTransientFailures(db, attempt.sourceId) };
  const failure = code ?? child?.error_code ?? "ingestion_failed";
  let rootState: string, dayState: string, error: string | null = failure;
  let dayAttempts = attempt.attempts;
  if (child?.state === "succeeded") {
    rootState = dayState = "succeeded"; error = null;
    next.retryAt = next.plannedRetryAt = null; next.uncertain = false; next.backoffStep = 0; next.consecutiveFailures = 0;
  } else if (deferred.has(failure) || (!child && retryable.has(failure))) {
    rootState = dayState = "postponed";
    dayAttempts = Math.max(0, dayAttempts - 1);
    next.retryAt = next.plannedRetryAt = new Date(now.getTime() + 60_000).toISOString(); next.uncertain = false;
  } else if (child && retryable.has(failure)) {
    next.firstAttemptDay ??= next.retryDay;
    if (next.consecutiveFailures >= 8) {
      rootState = dayState = "failed"; error = "source_needs_attention";
      next.retryAt = next.plannedRetryAt = null;
      next.uncertain = child.usage_id !== null && child.settled_at === null;
    } else {
    rootState = "postponed";
    const initialDay = next.retryDay === next.firstAttemptDay;
    dayState = initialDay ? "postponed" : "failed";
    let planned: Date;
    if (initialDay && dayAttempts < 3 && dayOf(now) === next.firstAttemptDay) {
      planned = new Date(now.getTime() + 60_000 * 2 ** Math.max(0, dayAttempts - 1));
    } else {
      // After the first actual check day, consume the +1 retry position even
      // when unknown billing or midnight skipped its remaining attempts.
      if (!initialDay) next.backoffStep = Math.max(next.backoffStep, 1);
      planned = afterDays(next.retryDay, retryDays[Math.min(next.backoffStep, 3)]);
      next.backoffStep = Math.min(next.backoffStep + 1, 3);
    }
    next.plannedRetryAt = planned.toISOString();
    next.uncertain = child.usage_id !== null && child.settled_at === null;
    const cooldown = new Date(child.finished_at ?? child.lease_until ?? now).getTime() + uncertainIngestionCooldownMs;
    next.retryAt = new Date(next.uncertain ? Math.max(planned.getTime(), cooldown) : planned.getTime()).toISOString();
    }
  } else {
    rootState = dayState = "failed";
    next.retryAt = next.plannedRetryAt = null;
    next.uncertain = !!child && child.usage_id !== null && child.settled_at === null;
  }
  next.dayAttempts = dayAttempts;
  const rootAttempts = attempt.id === attempt.rootId ? dayAttempts : attempt.rootAttempts;
  await db.query("UPDATE rule_jobs SET state=$2,attempts=$3,cursor=$4,error_code=$5,finished_at=$6,lease_until=NULL WHERE id=$1", [attempt.rootId, rootState, rootAttempts, JSON.stringify(next), error, now]);
  if (attempt.id !== attempt.rootId) await db.query("UPDATE rule_jobs SET state=$2,attempts=$3,cursor=$4,error_code=$5,finished_at=$6,lease_until=NULL WHERE id=$1", [attempt.id, dayState, dayAttempts, JSON.stringify(next), error, now]);
  if (rootState === "succeeded") await clearSourceRecrawlBackoff(db, attempt.sourceId, now);
}

export async function beginRecrawlAttempt(db: RulesConnection, sourceId: string, scheduledDate: string, now: Date): Promise<RecrawlAttempt | null> {
  return ingestionTransaction(db, async () => {
    const blocked = await db.query(`SELECT j.id FROM rule_jobs j JOIN rule_sources s USING(source_id)
      WHERE j.job_type='rule_source_recrawl' AND j.source_id=$1 AND j.state='failed'
      AND NOT(coalesce(j.error_code,'ingestion_failed')=ANY($2::text[]))
      AND (s.last_success_at IS NULL OR s.last_success_at<=coalesce(j.finished_at,j.created_at)) LIMIT 1`, [sourceId, [...retryable, ...deferred]]);
    if (blocked.rows.length) return null;
    const logicalKey = `${sourceId}:${scheduledDate}`;
    await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,cursor,created_at) VALUES('rule_source_recrawl',$1,$2,'pending',$3,$4) ON CONFLICT(job_type,idempotency_key) DO NOTHING", [logicalKey, sourceId, JSON.stringify(initialCursor(logicalKey, scheduledDate)), now]);
    const readRoot = async () => (await db.query<Parent>("SELECT id,state,attempts,cursor,lease_until FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1 FOR UPDATE", [logicalKey])).rows[0];
    let root = await readRoot();
    if (root.state === "succeeded") return null;
    if (root.state === "leased" && root.lease_until && new Date(root.lease_until) > now) return null;
    await expireIngestionLeases(db, sourceId, now);
    let cursor = parseCursor(root.cursor, logicalKey, scheduledDate, Number(root.attempts));
    const failures = await consecutiveTransientFailures(db, sourceId);
    if (failures >= 8) {
      const stopped = { ...cursor, consecutiveFailures: failures, retryAt: null, plannedRetryAt: null, leaseToken: null };
      await db.query("UPDATE rule_jobs SET state='failed',error_code='source_needs_attention',cursor=$2,finished_at=$3,lease_until=NULL WHERE id=$1", [root.id, JSON.stringify(stopped), now]);
      return null;
    }
    const child = await lastChild(db, cursor.lastKey);
    if (root.state === "leased") {
      const active = cursor.dayKey === logicalKey ? root : (await db.query<Parent>("SELECT id,state,attempts,cursor,lease_until FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1 FOR UPDATE", [cursor.dayKey])).rows[0];
      if (!active) throw new Error("recrawl_day_missing");
      await complete(db, { sourceId, id: active.id, rootId: root.id, rootAttempts: Number(root.attempts), cursor, attempts: cursor.dayAttempts, key: cursor.lastKey! }, child, child?.error_code ?? null, now);
      root = await readRoot(); cursor = parseCursor(root.cursor, logicalKey, scheduledDate, Number(root.attempts));
      if (root.state === "succeeded" || root.state === "failed") return null;
    } else if (cursor.uncertain && child?.settled_at) {
      // Settlement releases the billing wait, never the retry-day allowance.
      cursor = { ...cursor, uncertain: false, retryAt: cursor.plannedRetryAt };
      await db.query("UPDATE rule_jobs SET cursor=$2 WHERE id=$1", [root.id, JSON.stringify(cursor)]);
    }
    if (cursor.retryAt && new Date(cursor.retryAt) > now) return null;
    // A late enable/recovery day gets the same three-attempt allowance. Only
    // a consumed source failure establishes it; deferrals retain the allowance.
    const retryDay = dayOf(now), initialDay = retryDay === (cursor.firstAttemptDay ?? retryDay);
    if (initialDay && Number(root.attempts) >= 3) return null;
    const dayKey = initialDay ? logicalKey : `${logicalKey}:retry:${retryDay}`;
    let active = root;
    if (!initialDay) {
      await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,cursor,created_at) VALUES('rule_source_recrawl',$1,$2,'pending',$3,$4) ON CONFLICT(job_type,idempotency_key) DO NOTHING", [dayKey, sourceId, JSON.stringify(cursor), now]);
      active = (await db.query<Parent>("SELECT id,state,attempts,cursor,lease_until FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1 FOR UPDATE", [dayKey])).rows[0];
      if (active.state === "succeeded" || active.state === "failed" || Number(active.attempts) >= 1) return null;
    }
    const attempts = Number(active.attempts) + 1;
    const key = `recrawl:${dayKey}:call:${cursor.calls + 1}`;
    const next: Cursor = { ...cursor, calls: cursor.calls + 1, lastKey: key, retryDay, dayKey, dayAttempts: attempts,
      retryAt: new Date(now.getTime() + 180_000 + uncertainIngestionCooldownMs).toISOString(), uncertain: true, leaseToken: randomUUID() };
    await db.query("UPDATE rule_jobs SET state='leased',attempts=$2,cursor=$3,started_at=$4,lease_until=$5,error_code=NULL,finished_at=NULL WHERE id=$1", [root.id, initialDay ? attempts : Number(root.attempts), JSON.stringify(next), now, new Date(now.getTime() + 180_000)]);
    if (!initialDay) await db.query("UPDATE rule_jobs SET state='leased',attempts=$2,cursor=$3,started_at=$4,lease_until=$5,error_code=NULL,finished_at=NULL WHERE id=$1", [active.id, attempts, JSON.stringify(next), now, new Date(now.getTime() + 180_000)]);
    return { sourceId, id: active.id, rootId: root.id, rootAttempts: Number(root.attempts), cursor: next, attempts, key };
  });
}

export async function finishRecrawlAttempt(db: RulesConnection, attempt: RecrawlAttempt, code: string | null, now: Date) {
  return ingestionTransaction(db, async () => {
    const root = (await db.query<{ cursor: string; state: string }>("SELECT cursor,state FROM rule_jobs WHERE id=$1 FOR UPDATE", [attempt.rootId])).rows[0];
    if (!root || root.state !== "leased" || root.cursor !== JSON.stringify(attempt.cursor)) return false;
    if (attempt.id !== attempt.rootId) {
      const active = (await db.query<{ cursor: string; state: string }>("SELECT cursor,state FROM rule_jobs WHERE id=$1 FOR UPDATE", [attempt.id])).rows[0];
      if (!active || active.state !== "leased" || active.cursor !== JSON.stringify(attempt.cursor)) return false;
    }
    await complete(db, attempt, await lastChild(db, attempt.key), code, now);
    return true;
  });
}
