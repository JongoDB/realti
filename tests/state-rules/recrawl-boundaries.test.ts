import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch, type SourceRecrawlOptions } from "../../lib/state-rules/recrawl";
import { registerSource } from "../../lib/state-rules/sources";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const enabled = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const firstHour = new Date("2027-07-01T00:07:00Z");
let db: PGlite;

describe("docs/specs/state-rules.md: bounded recrawl invocation boundaries", () => {
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => {
    vi.restoreAllMocks();
    try { await db?.close(); } finally { vi.useRealTimers(); }
  });

  async function inventory(count: number) {
    const ids = Array.from({ length: count }, (_, index) => `boundary-${String(index).padStart(2, "0")}`);
    for (const sourceId of ids) await registerSource(db, {
      ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`,
      allowedPath: `/${sourceId}`, maxPdfPages: 1,
    });
    await db.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2,health='healthy'", [
      new Date("2027-06-30T12:00:00Z"), new Date("2027-07-30T23:59:59Z"),
    ]);
    return ids;
  }

  function options(now: Date, calls: string[]): SourceRecrawlOptions {
    return {
      now, env: enabled,
      ingestor: { kind: "memory", async fetch(source) {
        calls.push(source.sourceId);
        return { ok: true, evidence: {
          text: "Synthetic boundary-test public evidence.\n", finalUrl: source.canonicalUrl,
          retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture",
          statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1,
        } };
      } },
      preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
    };
  }

  it.each([
    { name: "disabled live flag", env: { ...enabled, RULES_LIVE_ENABLED: "false" } },
    { name: "missing key", env: { RULES_LIVE_ENABLED: "true", RULES_FIRECRAWL_CREDIT_CAP: "1000" } },
    { name: "zero cap", env: { ...enabled, RULES_FIRECRAWL_CREDIT_CAP: "0" } },
    { name: "invalid cap", env: { ...enabled, RULES_FIRECRAWL_CREDIT_CAP: "not-approved" } },
  ])("$name returns before database, preflight or provider work", async ({ env }) => {
    const calls: string[] = [];
    const input = { ...options(firstHour, calls), env };
    // Observe the real SQL boundary; no query implementation is replaced.
    const query = vi.spyOn(db, "query");
    const preflight = vi.spyOn(input, "preflight");
    expect(await runSourceRecrawlBatch(db, input)).toEqual({ code: "disabled", attempted: 0, succeeded: 0, postponed: 0, failed: 0 });
    expect(query).not.toHaveBeenCalled();
    expect(preflight).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("a duplicate invocation in the successful hour makes no calls or additional reservations", async () => {
    const ids = await inventory(2);
    const calls: string[] = [];
    expect(await runSourceRecrawlBatch(db, options(firstHour, calls))).toMatchObject({ code: "ok", attempted: 2, succeeded: 2 });
    const usage = (await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage ORDER BY job_id")).rows;
    expect(usage).toHaveLength(2);
    expect(await runSourceRecrawlBatch(db, options(new Date("2027-07-01T00:59:00Z"), calls)))
      .toEqual({ code: "busy", attempted: 0, succeeded: 0, postponed: 0, failed: 0 });
    expect(calls).toEqual(ids);
    expect((await db.query("SELECT job_id,reserved_credits,actual_credits,settled_at FROM rule_usage ORDER BY job_id")).rows).toEqual(usage);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_batch'")).rows).toHaveLength(1);
  });

  it("an independent later invocation resumes the persisted inventory cursor", async () => {
    const ids = await inventory(10);
    const firstCalls: string[] = [];
    expect(await runSourceRecrawlBatch(db, options(firstHour, firstCalls))).toMatchObject({ code: "ok", attempted: 8, succeeded: 8 });
    const scan = (await db.query<{ cursor: string; state: string; lease_until: Date | null }>("SELECT cursor,state,lease_until FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0];
    expect(JSON.parse(scan.cursor)).toMatchObject({ after: "boundary-07", leaseToken: null });
    expect(scan).toMatchObject({ state: "pending", lease_until: null });
    const laterCalls: string[] = [];
    expect(await runSourceRecrawlBatch(db, options(new Date("2027-07-01T01:07:00Z"), laterCalls)))
      .toMatchObject({ code: "ok", attempted: 2, succeeded: 2 });
    expect(firstCalls).toEqual(ids.slice(0, 8));
    expect(laterCalls).toEqual(["boundary-08", "boundary-09"]);
    expect((await db.query("SELECT id FROM rule_source_observations WHERE status='success'")).rows).toHaveLength(10);
    expect(JSON.parse((await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0].cursor))
      .toMatchObject({ after: "boundary-09", leaseToken: null });
  });

  it("the execution deadline leaves unstarted sources unreserved for the next invocation", async () => {
    await inventory(3);
    const calls: string[] = [];
    const input = options(firstHour, calls);
    let elapsed = 0;
    const fetch = input.ingestor.fetch.bind(input.ingestor);
    input.ingestor.fetch = async (source, limits) => {
      const result = await fetch(source, limits);
      elapsed = 95_000;
      return result;
    };
    const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    let result;
    try { result = await runSourceRecrawlBatch(db, input); } finally { clock.mockRestore(); }
    expect(result).toMatchObject({ code: "ok", attempted: 1, succeeded: 1 });
    expect(calls).toEqual(["boundary-00"]);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toHaveLength(1);
    expect((await db.query("SELECT source_id FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toEqual([{ source_id: "boundary-00" }]);
    expect((await db.query("SELECT last_attempt_at FROM rule_sources WHERE source_id IN ('boundary-01','boundary-02') ORDER BY source_id")).rows)
      .toEqual([{ last_attempt_at: null }, { last_attempt_at: null }]);
    const scan = (await db.query<{ cursor: string; state: string; lease_until: Date | null }>("SELECT cursor,state,lease_until FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0];
    expect(JSON.parse(scan.cursor)).toMatchObject({ after: "boundary-00", leaseToken: null });
    expect(scan).toMatchObject({ state: "pending", lease_until: null });
    const later: string[] = [];
    expect(await runSourceRecrawlBatch(db, options(new Date("2027-07-01T01:07:00Z"), later))).toMatchObject({ code: "ok", attempted: 2, succeeded: 2 });
    expect(later).toEqual(["boundary-01", "boundary-02"]);
  });

  it("an exhausted live credit cap leaves queued jobs without preflight, HTTP or reserved spend", async () => {
    await inventory(2);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(firstHour);
    const calls: string[] = [];
    const input = options(firstHour, calls);
    input.env = { ...enabled, RULES_FIRECRAWL_CREDIT_CAP: "1" };
    input.ingestor = { ...input.ingestor, kind: "firecrawl" };
    const preflight = vi.spyOn(input, "preflight");
    expect(await runSourceRecrawlBatch(db, input)).toMatchObject({ code: "ok", attempted: 2, succeeded: 0, postponed: 2, failed: 0 });
    expect(preflight).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toHaveLength(0);
    expect((await db.query("SELECT state,error_code,started_at FROM rule_jobs WHERE job_type='ingest' ORDER BY source_id")).rows)
      .toEqual([
        { state: "postponed", error_code: "budget_exhausted", started_at: null },
        { state: "postponed", error_code: "budget_exhausted", started_at: null },
      ]);
    expect((await db.query("SELECT state,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl' ORDER BY source_id")).rows)
      .toEqual([{ state: "postponed", attempts: 0 }, { state: "postponed", attempts: 0 }]);
  });
});
