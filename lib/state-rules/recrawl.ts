import "server-only";
import { randomUUID } from "node:crypto";
import { sourceCheckWindow, sourceOverdueDeadlines, type SourceFreshnessInput } from "./freshness";
import { IngestionError } from "./source-types";
import { liveFirecrawl } from "./jobs";
import { ingestionTransaction, type RulesConnection } from "./persistence";
import { ingestSource } from "./sources";
import { beginRecrawlAttempt, finishRecrawlAttempt } from "./recrawl-attempts";
import { recordSourceOverdue } from "./source-invalidation";
import type { RuleAI } from "./ai-types";
import { runQueuedSourceRechecks } from "./ai";
import { createLiveRuleAI, ruleAIAvailability } from "./providers/ai-gateway";
import type { Preflight, SourceIngestor } from "./source-types";

export type SourceRecrawlOptions = {
  now: Date; env: Readonly<Record<string, string | undefined>>;
  ingestor: SourceIngestor; preflight: Preflight;
  ai?: RuleAI;
};
export type SourceRecrawlResult = {
  code: "ok" | "disabled" | "busy" | "retry" | "provider_unavailable";
  attempted: number; succeeded: number; postponed: number; failed: number;
};
type Cursor = { schemaVersion: 1; after: string | null; leaseToken: string | null; heldSourceId: string | null; holdRuns: number };
type SourceRow = SourceFreshnessInput & { sourceId: string; allowedHost: string; lastAttemptAt: Date | null };
const sourceLimit = 8;
// Scan bounded metadata past a delayed host without starting extra work.
const inventoryLimit = 64;
const priorityLimit = 2;
const leaseMs = 180_000;
const executionMs = 165_000;
// Existing ingestion bounds: preflight30s + provider30s + commit10s. Leave
// enough time for a started attempt to finish, then release unstarted work.
const attemptMs = 70_000;

function cursorOf(raw: string | null): Cursor {
  if (!raw) return { schemaVersion: 1, after: null, leaseToken: null, heldSourceId: null, holdRuns: 0 };
  const value = JSON.parse(raw);
  if (value?.schemaVersion !== 1 || !(value.after === null || typeof value.after === "string")) throw new Error("invalid_recrawl_cursor");
  return { schemaVersion: 1, after: value.after, leaseToken: typeof value.leaseToken === "string" ? value.leaseToken : null,
    heldSourceId: typeof value.heldSourceId === "string" ? value.heldSourceId : null,
    holdRuns: Number.isInteger(value.holdRuns) && value.holdRuns > 0 ? Math.min(value.holdRuns, 2) : 0 };
}

export async function runSourceRecrawlBatch(db: RulesConnection, options: SourceRecrawlOptions): Promise<SourceRecrawlResult> {
  const result: SourceRecrawlResult = { code: "ok", attempted: 0, succeeded: 0, postponed: 0, failed: 0 };
  if (!liveFirecrawl(options.env).enabled) return { ...result, code: "disabled" };
  const started = performance.now();
  const currentTime = () => options.ingestor.kind === "firecrawl" ? new Date() : options.now;
  const leaseToken = randomUUID();
  const batchKey = options.now.toISOString().slice(0, 13);
  const claim = await ingestionTransaction(db, async () => {
    await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,state,cursor,created_at) VALUES('rule_source_scan','inventory','pending',$1,$2) ON CONFLICT(job_type,idempotency_key) DO NOTHING", [JSON.stringify({ schemaVersion: 1, after: null, leaseToken: null }), options.now]);
    const row = (await db.query<{ id: string; state: string; lease_until: Date | null; cursor: string | null }>("SELECT id,state,lease_until,cursor FROM rule_jobs WHERE job_type='rule_source_scan' AND idempotency_key='inventory' FOR UPDATE")).rows[0];
    if (row.state === "leased" && row.lease_until && new Date(row.lease_until) > options.now) return null;
    const receipt = (await db.query<{ id: string }>("INSERT INTO rule_jobs(job_type,idempotency_key,state,created_at,started_at,lease_until) VALUES('rule_source_batch',$1,'leased',$2,$2,$3) ON CONFLICT(job_type,idempotency_key) DO NOTHING RETURNING id", [batchKey, options.now, new Date(options.now.getTime() + leaseMs)])).rows[0];
    if (!receipt) return null;
    const cursor = { ...cursorOf(row.cursor), leaseToken };
    await db.query("UPDATE rule_jobs SET state='leased',cursor=$2,started_at=$3,lease_until=$4,finished_at=NULL WHERE id=$1", [row.id, JSON.stringify(cursor), options.now, new Date(options.now.getTime() + leaseMs)]);
    return { id: row.id, receiptId: receipt.id, cursor };
  });
  if (!claim) return { ...result, code: "busy" };
  let cursor: Cursor = claim.cursor;
  try {
    // Marker changes and cursor progress have the same scan lease owner.
    // Each source has one durable marker, keeping the inventory cursor small.
    const save = async (next: Cursor, priority?: { sourceId: string; pending: boolean }) => {
      await ingestionTransaction(db, async () => {
        const saved = await db.query("UPDATE rule_jobs SET cursor=$2 WHERE id=$1 AND state='leased' AND cursor=$3 RETURNING id", [claim.id, JSON.stringify(next), JSON.stringify(cursor)]);
        if (!saved.rows.length) throw new Error("recrawl_lease_lost");
        if (priority) await db.query(`INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,created_at,finished_at)
          VALUES('rule_source_priority',$1,$1,$2,$3,$3) ON CONFLICT(job_type,idempotency_key)
          DO UPDATE SET state=excluded.state,finished_at=excluded.finished_at`, [priority.sourceId, priority.pending ? "pending" : "succeeded", currentTime()]);
      });
      cursor = next;
    };
    const select = async (after: string | null) => (await db.query<SourceRow>(`SELECT source_id AS "sourceId",allowed_host AS "allowedHost",interval_days AS "intervalDays",last_success_at AS "lastSuccessAt",next_due_at AS "nextDueAt",last_attempt_at AS "lastAttemptAt",rights
      FROM rule_sources s WHERE rights IN ('public_government','permitted_public') AND ($1::text IS NULL OR source_id>$1)
        AND NOT EXISTS(SELECT 1 FROM rule_jobs j WHERE j.job_type='rule_source_priority' AND j.state='pending' AND j.source_id=s.source_id)
      ORDER BY source_id LIMIT $2`, [after, inventoryLimit])).rows;
    const delayedHosts = new Map<string, number>();
    const fits = () => result.attempted < sourceLimit && performance.now() - started + attemptMs < executionMs;
    const blockedHost = (source: SourceRow) => (delayedHosts.get(source.allowedHost) ?? 0) > performance.now();
    // Both paths use the same logical-attempt, billing and provider admission.
    const check = async (source: SourceRow): Promise<{ code: string | null; pending: boolean }> => {
      const now = currentTime();
      const window = sourceCheckWindow(source, now);
      if (window.due) {
        for (const deadline of sourceOverdueDeadlines(source, now)) await ingestionTransaction(db, () => recordSourceOverdue(db, source.sourceId, deadline, now));
        const attempt = await beginRecrawlAttempt(db, source.sourceId, window.scheduledDate, now);
        if (attempt) {
          result.attempted++;
          let code: string | null = "ingestion_failed";
          let crawlDelayMs = 0;
          try {
            const checked = await ingestSource(db, source.sourceId, {
              ...options, now: currentTime(), idempotencyKey: attempt.key,
              expectedLastAttemptAt: source.lastAttemptAt ? new Date(source.lastAttemptAt).toISOString() : null,
              preflight: async target => {
                const prepared = await options.preflight(target);
                crawlDelayMs = prepared.crawlDelayMs;
                return prepared;
              },
            });
            code = checked.code ?? null;
            if (checked.status === "success") result.succeeded++;
            else if (checked.status === "failure") result.failed++;
            else result.postponed++;
          } catch (error) {
            code = error instanceof IngestionError ? error.code : "ingestion_failed";
            if (["stale_source", "ingestion_busy"].includes(code)) result.postponed++;
            else result.failed++;
          } finally {
            if (!await finishRecrawlAttempt(db, attempt, code, currentTime())) throw new Error("recrawl_attempt_lease_lost");
          }
          if (["provider_account_unavailable", "provider_service_unavailable", "provider_http_429"].includes(code ?? "")) {
            result.code = "provider_unavailable";
          }
          if (code === "crawl_delay") delayedHosts.set(source.allowedHost, performance.now() + crawlDelayMs);
          return { code, pending: ["crawl_delay", "rate_limited", "concurrency_limited", "ingestion_busy"].includes(code ?? "") || result.code === "provider_unavailable" };
        }
        return { code: null, pending: true };
      }
      return { code: null, pending: false };
    };
    const priorities = (await db.query<SourceRow>(`SELECT s.source_id AS "sourceId",s.allowed_host AS "allowedHost",s.interval_days AS "intervalDays",s.last_success_at AS "lastSuccessAt",s.next_due_at AS "nextDueAt",s.last_attempt_at AS "lastAttemptAt",s.rights
      FROM rule_jobs j JOIN rule_sources s USING(source_id) WHERE j.job_type='rule_source_priority' AND j.state='pending' AND s.rights IN ('public_government','permitted_public')
      ORDER BY coalesce(j.finished_at,j.created_at),j.id LIMIT $1`, [priorityLimit])).rows;
    const visited = new Set<string>();
    let admissionStopped = false;
    for (const source of priorities) {
      if (!fits()) break;
      visited.add(source.sourceId);
      const outcome = blockedHost(source) ? { code: "crawl_delay", pending: true } : await check(source);
      await save(cursor, { sourceId: source.sourceId, pending: outcome.pending });
      if (result.code === "provider_unavailable" || ["rate_limited", "concurrency_limited"].includes(outcome.code ?? "")) { admissionStopped = true; break; }
    }
    let sources = admissionStopped ? [] : await select(cursor.after);
    if (!admissionStopped && !sources.length && cursor.after !== null) sources = await select(null);
    let deferredHead = false;
    for (const source of sources) {
      if (!fits()) break;
      const blocked = sourceCheckWindow(source, currentTime()).due && blockedHost(source);
      const outcome = visited.has(source.sourceId) || blocked ? null : await check(source);
      if (result.code === "provider_unavailable" || ["rate_limited", "concurrency_limited"].includes(outcome?.code ?? "")) break;
      if (blocked) {
        // Skipped siblings must survive advancing past a delayed host too.
        if (!deferredHead) await save(cursor, { sourceId: source.sourceId, pending: true });
      } else if (outcome?.code === "crawl_delay") {
        if (!deferredHead) {
          const holdRuns = cursor.heldSourceId === source.sourceId ? cursor.holdRuns + 1 : 1;
          if (holdRuns < 2) {
            await save({ ...cursor, heldSourceId: source.sourceId, holdRuns });
            deferredHead = true;
          } else {
            await save({ ...cursor, heldSourceId: null, holdRuns: 0 }, { sourceId: source.sourceId, pending: true });
          }
        } else await save(cursor, { sourceId: source.sourceId, pending: true });
      } else if (outcome?.code === "ingestion_busy") deferredHead = true;
      if (!deferredHead) await save({ ...cursor, after: source.sourceId, heldSourceId: null, holdRuns: 0 });
    }
  } catch {
    result.code = "retry";
    result.failed++;
  } finally {
    await ingestionTransaction(db, async () => {
      const released = await db.query("UPDATE rule_jobs SET state='pending',cursor=$2,lease_until=NULL,finished_at=$3 WHERE id=$1 AND state='leased' AND cursor=$4 RETURNING id", [claim.id, JSON.stringify({ ...cursor, leaseToken: null }), currentTime(), JSON.stringify(cursor)]);
      await db.query("UPDATE rule_jobs SET state=$2,error_code=$3,lease_until=NULL,finished_at=$4 WHERE id=$1", [claim.receiptId, result.code === "retry" || !released.rows.length ? "failed" : "succeeded", result.code === "retry" || !released.rows.length ? "batch_failed" : null, currentTime()]);
      if (!released.rows.length) result.code = "retry";
    });
  }
  // The existing checker has a 150-second request bound. One check may run
  // only when that bound plus commit headroom fits this invocation. Sources
  // remain independently scheduled when any AI gate is closed.
  if (result.code === "ok" && performance.now() - started + 160_000 < executionMs && ruleAIAvailability(options.env, "monthly").enabled) {
    try {
      await runQueuedSourceRechecks(db, { env: options.env,
        ai: options.ai ?? createLiveRuleAI(options.env, "monthly"),
        now: currentTime(), maxChecks: 1 });
    } catch { result.code = "retry"; result.failed++; }
  }
  return result;
}
