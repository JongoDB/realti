import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import { IngestionError, type FetchResult, type Source } from "../../lib/state-rules/source-types";
import { sourceCheckWindow } from "../../lib/state-rules/freshness";
import { settleReservation } from "../../lib/state-rules/jobs";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const preflight = async (source: Source) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const });
const success = (source: Source, now: Date): FetchResult => ({ ok: true, evidence: {
  text: "Synthetic public source evidence.\n", finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(),
  providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html",
  numPages: null, totalPages: null, pages: [], credits: 1,
} });
type UsageRow = { job_id: string; reserved_credits: number; actual_credits: number | null; settled_at: Date | null };
let db: PGlite;

describe("docs/specs/state-rules.md: bounded transient retries and first actual check day", () => {
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });

  async function fixture(lastSuccess = "2027-07-15T12:00:00Z") {
    const source = { ...publicPdf, sourceId: "attention-source", maxPdfPages: 1 };
    await registerSource(db, source);
    await db.query("UPDATE rule_sources SET last_success_at=$2,health='healthy' WHERE source_id=$1", [source.sourceId, new Date(lastSuccess)]);
    const calls: string[] = [];
    let response: FetchResult = { ok: false, code: "source_error_page", credits: 0 };
    const tick = (at: string) => runSourceRecrawlBatch(db, {
      now: new Date(at), env, preflight,
      ingestor: { kind: "memory", async fetch() { calls.push(at); return structuredClone(response); } },
    });
    return { source, calls, tick, setResponse: (value: FetchResult) => { response = value; } };
  }

  it.each([
    { label: "known billing across the July boundary", credits: 0, lastSuccess: "2027-05-16T12:00:00Z", dates: [
      "2027-06-15T00:07:00Z", "2027-06-15T01:07:00Z", "2027-06-15T02:07:00Z", "2027-06-16T00:07:00Z",
      "2027-06-18T00:07:00Z", "2027-06-22T00:07:00Z", "2027-06-29T00:07:00Z", "2027-07-01T00:07:00Z",
    ] },
    { label: "unknown billing retains every reservation", credits: null, lastSuccess: "2027-07-15T12:00:00Z", dates: [
      "2027-08-14T00:07:00Z", "2027-08-15T00:07:00Z", "2027-08-17T00:07:00Z", "2027-08-21T00:07:00Z",
      "2027-08-28T00:07:00Z", "2027-09-04T00:07:00Z", "2027-09-11T00:07:00Z", "2027-09-18T00:07:00Z",
    ] },
  ])("eight consecutive transient failures need owner attention: $label", async ({ credits, lastSuccess, dates }) => {
    const f = await fixture(lastSuccess);
    f.setResponse({ ok: false, code: "source_error_page", credits });
    for (const at of dates) expect(await f.tick(at)).toMatchObject({ attempted: 1, failed: 1 });
    expect(f.calls).toEqual(dates);
    const attention = (await db.query<{ state: string; cursor: string; error_code: string }>(
      "SELECT state,cursor,error_code FROM rule_jobs WHERE job_type='rule_source_recrawl' AND error_code='source_needs_attention'",
    )).rows;
    expect(attention.length).toBeGreaterThan(0);
    for (const row of attention) {
      expect(row.state).toBe("failed");
      expect(JSON.parse(row.cursor)).toMatchObject({ consecutiveFailures: 8, retryAt: null, plannedRetryAt: null });
    }
    const usage = (await db.query<UsageRow>("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage ORDER BY job_id")).rows;
    expect(usage).toHaveLength(8);
    if (credits === null) expect(usage).toEqual(Array.from({ length: 8 }, () => expect.objectContaining({ reserved_credits: 2, actual_credits: null, settled_at: null })));
    for (const at of ["2027-09-25T00:07:00Z", "2028-07-01T00:07:00Z"]) {
      expect(await f.tick(at)).toMatchObject({ attempted: 0 });
    }
    expect(f.calls).toHaveLength(8);
    expect((await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage ORDER BY job_id")).rows).toEqual(usage);
    const source = (await db.query<{ lastSuccessAt: Date; nextDueAt: Date; intervalDays: number }>(
      'SELECT last_success_at AS "lastSuccessAt",next_due_at AS "nextDueAt",interval_days AS "intervalDays" FROM rule_sources',
    )).rows[0];
    expect(sourceCheckWindow(source, new Date("2028-07-01T00:07:00Z")).overdue).toBe(true);

    // Owner recovery is a real successful ingestion; settling or changing a
    // scheduled identity cannot grant a fresh automatic retry allowance.
    const recoveredAt = new Date("2028-07-02T00:07:00Z");
    expect(await ingestSource(db, f.source.sourceId, { now: recoveredAt, env: {}, preflight, idempotencyKey: "owner-recovery",
      ingestor: { kind: "memory", async fetch(source) { return success(source, recoveredAt); } },
    })).toMatchObject({ status: "success" });
    expect(await f.tick("2028-08-01T00:07:00Z")).toMatchObject({ attempted: 1, failed: 1 });
    expect(f.calls).toHaveLength(9);
    const resumed = (await db.query<{ cursor: string; state: string }>(
      "SELECT cursor,state FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [f.source.sourceId + ":2028-08-01"],
    )).rows[0];
    expect(resumed.state).toBe("postponed");
    expect(JSON.parse(resumed.cursor)).toMatchObject({ consecutiveFailures: 1 });
    if (credits === null) expect((await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage WHERE job_id=ANY($1::uuid[]) ORDER BY job_id", [usage.map(row => row.job_id)])).rows).toEqual(usage);
  });

  it("settling old uncertain bills after manual recovery cannot recount those failures against the next check", async () => {
    const f = await fixture();
    f.setResponse({ ok: false, code: "source_error_page", credits: null });
    for (const at of [
      "2027-08-14T00:07:00Z", "2027-08-15T00:07:00Z", "2027-08-17T00:07:00Z", "2027-08-21T00:07:00Z",
      "2027-08-28T00:07:00Z", "2027-09-04T00:07:00Z", "2027-09-11T00:07:00Z", "2027-09-18T00:07:00Z",
    ]) await f.tick(at);
    expect(f.calls).toHaveLength(8);
    expect((await db.query("SELECT id FROM rule_jobs WHERE error_code='source_needs_attention'")).rows.length).toBeGreaterThan(0);
    const oldJobs = (await db.query<{ id: string; started_at: Date }>("SELECT id,started_at FROM rule_jobs WHERE job_type='ingest' ORDER BY id")).rows;
    expect(oldJobs).toHaveLength(8);
    expect((await db.query("SELECT settled_at FROM rule_usage")).rows).toEqual(Array.from({ length: 8 }, () => ({ settled_at: null })));

    const recoveredAt = new Date("2027-09-20T00:07:00Z");
    expect(await ingestSource(db, f.source.sourceId, { now: recoveredAt, env: {}, preflight, idempotencyKey: "owner-recovers-before-settlement",
      ingestor: { kind: "memory", async fetch(source) { return success(source, recoveredAt); } },
    })).toMatchObject({ status: "success" });
    const settledAt = new Date("2027-09-21T00:07:00Z");
    for (const job of oldJobs) await settleReservation(db, job.id, 2, settledAt);
    const oldIds = oldJobs.map(job => job.id);
    expect((await db.query("SELECT id,started_at FROM rule_jobs WHERE id=ANY($1::uuid[]) ORDER BY id", [oldIds])).rows).toEqual(oldJobs);
    expect((await db.query("SELECT finished_at FROM rule_jobs WHERE id=ANY($1::uuid[])", [oldIds])).rows)
      .toEqual(Array.from({ length: 8 }, () => ({ finished_at: settledAt })));
    const paid = (await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage WHERE job_id=ANY($1::uuid[]) ORDER BY job_id", [oldIds])).rows;
    expect(paid).toEqual(oldJobs.map(job => ({ job_id: job.id, reserved_credits: 2, actual_credits: 2, settled_at: settledAt })));

    expect(await f.tick("2027-10-20T00:07:00Z")).toMatchObject({ attempted: 1, failed: 1 });
    expect(f.calls).toHaveLength(9);
    const resumed = (await db.query<{ cursor: string; state: string }>(
      "SELECT cursor,state FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [f.source.sourceId + ":2027-10-20"],
    )).rows[0];
    expect(resumed.state).toBe("postponed");
    expect(JSON.parse(resumed.cursor)).toMatchObject({ consecutiveFailures: 1 });
    expect((await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage WHERE job_id=ANY($1::uuid[]) ORDER BY job_id", [oldIds])).rows).toEqual(paid);
  });

  it("a missed due day gets three attempts on the first actual check day before daily backoff", async () => {
    const f = await fixture();
    for (const hour of [0, 1, 2]) expect(await f.tick(`2027-08-18T0${hour}:07:00Z`)).toMatchObject({ attempted: 1, failed: 1 });
    expect(await f.tick("2027-08-18T03:07:00Z")).toMatchObject({ attempted: 0 });
    expect(f.calls).toHaveLength(3);
    const root = (await db.query<{ cursor: string; attempts: number }>(
      "SELECT cursor,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [f.source.sourceId + ":2027-08-14"],
    )).rows[0];
    expect(root.attempts).toBe(3);
    expect(JSON.parse(root.cursor)).toMatchObject({ firstAttemptDay: "2027-08-18", consecutiveFailures: 3, retryAt: "2027-08-19T00:00:00.000Z" });
    expect(await f.tick("2027-08-19T00:07:00Z")).toMatchObject({ attempted: 1, failed: 1 });
    expect(await f.tick("2027-08-20T00:07:00Z")).toMatchObject({ attempted: 0 });
    expect(await f.tick("2027-08-21T00:07:00Z")).toMatchObject({ attempted: 1, failed: 1 });
    expect(f.calls.map(at => at.slice(0, 10))).toEqual(["2027-08-18", "2027-08-18", "2027-08-18", "2027-08-19", "2027-08-21"]);
  });

  it("postponed robots outages still count toward eight transient source failures", async () => {
    const f = await fixture();
    const checks: string[] = [];
    const tick = (at: string) => runSourceRecrawlBatch(db, {
      now: new Date(at), env,
      preflight: async () => { checks.push(at); throw new IngestionError("robots_unavailable", "unavailable"); },
      ingestor: { kind: "memory", async fetch(): Promise<FetchResult> { throw new Error("Unavailable robots must prevent provider work"); } },
    });
    for (const at of [
      "2027-08-14T00:07:00Z", "2027-08-14T01:07:00Z", "2027-08-14T02:07:00Z", "2027-08-15T00:07:00Z",
      "2027-08-17T00:07:00Z", "2027-08-21T00:07:00Z", "2027-08-28T00:07:00Z", "2027-09-04T00:07:00Z",
    ]) await tick(at);
    expect(checks).toHaveLength(8);
    expect((await db.query("SELECT id FROM rule_jobs WHERE source_id=$1 AND error_code='source_needs_attention'", [f.source.sourceId])).rows.length).toBeGreaterThan(0);
    expect(await tick("2027-09-11T00:07:00Z")).toMatchObject({ attempted: 0 });
    expect(checks).toHaveLength(8);
    expect((await db.query("SELECT actual_credits FROM rule_usage")).rows).toEqual(Array.from({ length: 8 }, () => ({ actual_credits: 0 })));
  });

  it("an account deferral consumes neither a transient failure nor the first actual check day", async () => {
    const f = await fixture();
    f.setResponse({ ok: false, code: "provider_account_unavailable", credits: 0 });
    await f.tick("2027-08-18T00:07:00Z");
    const deferred = (await db.query<{ cursor: string; attempts: number }>(
      "SELECT cursor,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [f.source.sourceId + ":2027-08-14"],
    )).rows[0];
    expect(deferred.attempts).toBe(0);
    expect(JSON.parse(deferred.cursor)).toMatchObject({ firstAttemptDay: null, consecutiveFailures: 0 });
    f.setResponse({ ok: false, code: "source_error_page", credits: 0 });
    for (const hour of [0, 1, 2]) expect(await f.tick(`2027-08-19T0${hour}:07:00Z`)).toMatchObject({ attempted: 1, failed: 1 });
    expect(f.calls).toHaveLength(4);
  });
});
