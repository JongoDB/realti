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
type Cursor = { schemaVersion: 1; after: string | null; leaseToken: string | null };
type SourceRow = SourceFreshnessInput & { sourceId: string; allowedHost: string; lastAttemptAt: Date | null };
const sourceLimit = 8;
// Scan bounded metadata past a delayed host without starting extra work.
const inventoryLimit = 64;
const leaseMs = 180_000;
const executionMs = 165_000;
// Existing ingestion bounds: preflight30s + provider30s + commit10s. Leave
// enough time for a started attempt to finish, then release unstarted work.
const attemptMs = 70_000;

function cursorOf(raw: string | null): Cursor {
  if (!raw) return { schemaVersion: 1, after: null, leaseToken: null };
  const value = JSON.parse(raw);
  if (value?.schemaVersion !== 1 || !(value.after === null || typeof value.after === "string")) throw new Error("invalid_recrawl_cursor");
  return { schemaVersion: 1, after: value.after, leaseToken: typeof value.leaseToken === "string" ? value.leaseToken : null };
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
  let cursor = claim.cursor;
  try {
    const select = async (after: string | null) => (await db.query<SourceRow>(`SELECT source_id AS "sourceId",allowed_host AS "allowedHost",interval_days AS "intervalDays",last_success_at AS "lastSuccessAt",next_due_at AS "nextDueAt",last_attempt_at AS "lastAttemptAt"
      FROM rule_sources WHERE ($1::text IS NULL OR source_id>$1) ORDER BY source_id LIMIT $2`, [after, inventoryLimit])).rows;
    let sources = await select(cursor.after);
    if (!sources.length && cursor.after !== null) sources = await select(null);
    const delayedHosts = new Map<string, number>();
    let deferredHead = false;
    for (const source of sources) {
      if (result.attempted >= sourceLimit || performance.now() - started + attemptMs >= executionMs) break;
      if ((delayedHosts.get(source.allowedHost) ?? 0) > performance.now()) continue;
      const now = currentTime();
      const window = sourceCheckWindow(source, now);
      if (window.due) {
        for (const deadline of sourceOverdueDeadlines(source, now)) await ingestionTransaction(db, () => recordSourceOverdue(db, source.sourceId, deadline, now));
        const attempt = await beginRecrawlAttempt(db, source.sourceId, window.scheduledDate, now);
        if (attempt) {
          result.attempted++;
          let code: string | null = "ingestion_failed";
          let retryFirst = false;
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
            retryFirst = checked.status === "postponed" && ["crawl_delay", "rate_limited", "concurrency_limited", "ingestion_busy"].includes(code ?? "");
            if (checked.status === "success") result.succeeded++;
            else if (checked.status === "failure") result.failed++;
            else result.postponed++;
          } catch (error) {
            code = error instanceof IngestionError ? error.code : "ingestion_failed";
            if (["stale_source", "ingestion_busy"].includes(code)) result.postponed++;
            else result.failed++;
            if (code === "ingestion_busy") retryFirst = true;
          } finally {
            if (!await finishRecrawlAttempt(db, attempt, code, currentTime())) throw new Error("recrawl_attempt_lease_lost");
          }
          if (code === "provider_account_unavailable") {
            result.code = "provider_unavailable";
            break;
          }
          // Keep the earliest deferred head, but let other hosts use this
          // batch's remaining slots. Shared admission limits still stop work.
          if (retryFirst) {
            deferredHead = true;
            if (code === "crawl_delay") delayedHosts.set(source.allowedHost, performance.now() + crawlDelayMs);
            if (code === "rate_limited" || code === "concurrency_limited") break;
          }
        }
      }
      if (deferredHead) continue;
      const next = { ...cursor, after: source.sourceId };
      const saved = await db.query("UPDATE rule_jobs SET cursor=$2 WHERE id=$1 AND state='leased' AND cursor=$3 RETURNING id", [claim.id, JSON.stringify(next), JSON.stringify(cursor)]);
      if (!saved.rows.length) throw new Error("recrawl_lease_lost");
      cursor = next;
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
