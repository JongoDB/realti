import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import type { FetchResult, Source, SourceIngestor } from "../../lib/state-rules/source-types";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-never-live", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const preflight = async (source: Source) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const });
function evidence(source: Source, now: Date): FetchResult {
  return { ok: true, evidence: { text: "Synthetic public source evidence.\n", finalUrl: source.canonicalUrl,
    retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200,
    contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } };
}
let db: PGlite;
describe("docs/specs/state-rules.md: reviewed retry days and source-local batch recovery", () => {
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });
  async function add(sourceId: string) {
    const source = { ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`, allowedPath: `/${sourceId}`, maxPdfPages: 1 };
    await registerSource(db, source);
    await db.query("UPDATE rule_sources SET last_success_at=$2,next_due_at=$3,health='healthy' WHERE source_id=$1", [sourceId, new Date("2027-07-15T12:00:00Z"), new Date("2027-08-14T23:59:59Z")]);
    return source;
  }
  async function daily() {
    const source = await add("daily"), calls: string[] = [];
    let response: FetchResult | null = { ok: false, code: "source_http_429", credits: 0 };
    const tick = (at: string) => {
      const now = new Date(at);
      return runSourceRecrawlBatch(db, { now, env, preflight,
        ingestor: { kind: "memory", async fetch(row) { calls.push(at); return response ?? evidence(row, now); } } });
    };
    const initial = async () => { for (const hour of [0, 1, 2]) await tick(`2027-08-14T0${hour}:07:00Z`); };
    return { source, calls, tick, initial, setResponse: (next: FetchResult | null) => { response = next; } };
  }

  it("uses three due-day attempts then one attempt on +1, +2, +4 and weekly retry days", async () => {
    const f = await daily(); await f.initial();
    await f.tick("2027-08-14T03:07:00Z");
    expect(f.calls).toHaveLength(3);
    for (const day of ["2027-08-15", "2027-08-17", "2027-08-21", "2027-08-28", "2027-09-04"]) {
      const before = f.calls.length;
      expect((await f.tick(day + "T00:07:00Z")).attempted).toBe(1);
      await f.tick(day + "T01:07:00Z");
      await f.tick(day + "T23:07:00Z");
      expect(f.calls).toHaveLength(before + 1);
    }
    expect(f.calls.map(value => value.slice(0, 10))).toEqual(["2027-08-14", "2027-08-14", "2027-08-14", "2027-08-15", "2027-08-17", "2027-08-21", "2027-08-28", "2027-09-04"]);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toHaveLength(6);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toHaveLength(8);
  });

  it("a retry-day success clears backoff and advances the ordinary interval", async () => {
    const f = await daily(); await f.initial();
    await f.tick("2027-08-15T00:07:00Z");
    await f.tick("2027-08-16T00:07:00Z");
    expect(f.calls).toHaveLength(4);
    f.setResponse(null);
    expect(await f.tick("2027-08-17T00:07:00Z")).toMatchObject({ attempted: 1, succeeded: 1 });
    await f.tick("2027-08-18T00:07:00Z"); await f.tick("2027-09-15T00:07:00Z");
    expect(f.calls).toHaveLength(5);
    expect((await db.query("SELECT last_success_at,next_due_at FROM rule_sources WHERE source_id=$1", [f.source.sourceId])).rows).toEqual([{ last_success_at: new Date("2027-08-17T00:07:00Z"), next_due_at: new Date("2027-09-16T23:59:59Z") }]);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_recrawl' AND state IN ('pending','postponed','leased')")).rows).toEqual([]);
  });

  it("a permanent retry-day failure stops the backoff without freeing unknown spend", async () => {
    const f = await daily(); await f.initial();
    f.setResponse({ ok: false, code: "rights_denied", credits: null });
    await f.tick("2027-08-15T00:07:00Z");
    for (const day of ["2027-08-17", "2027-08-21", "2028-07-01"]) await f.tick(day + "T00:07:00Z");
    expect(f.calls).toHaveLength(4);
    expect((await db.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage WHERE settled_at IS NULL")).rows).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
  });

  it("July 1 gets its own full three attempts while an interval backoff is pending", async () => {
    const f = await daily();
    await db.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2", [new Date("2027-05-28T12:00:00Z"), new Date("2027-06-27T23:59:59Z")]);
    for (const hour of [0, 1, 2]) await f.tick(`2027-06-27T0${hour}:07:00Z`);
    await f.tick("2027-06-28T00:07:00Z"); await f.tick("2027-06-30T00:07:00Z");
    expect(f.calls).toHaveLength(5);
    for (const hour of [0, 1, 2]) expect((await f.tick(`2027-07-01T0${hour}:07:00Z`)).attempted).toBe(1);
    await f.tick("2027-07-01T03:07:00Z");
    expect(f.calls).toHaveLength(8);
    expect((await db.query("SELECT attempts FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [f.source.sourceId + ":2027-07-01"])).rows).toEqual([{ attempts: 3 }]);
  });

  it.each(["source_http_5xx", "source_http_429", "source_error_page", "ingestion_failed", "lease_lost", "request_timeout"])("a %s is retried rather than fencing the source permanently", async code => {
    const f = await daily(); f.setResponse({ ok: false, code, credits: 0 });
    await f.tick("2027-08-14T00:07:00Z"); await f.tick("2027-08-14T01:07:00Z");
    expect(f.calls).toHaveLength(2);
  });

  it.each(["rights_denied", "robots_denied", "source_http_error", "blocked_content", "invalid_provider_result"])("a permanent %s waits for owner recovery", async code => {
    const f = await daily(); f.setResponse({ ok: false, code, credits: 0 });
    await f.tick("2027-08-14T00:07:00Z"); await f.tick("2027-08-14T01:07:00Z"); await f.tick("2027-08-15T00:07:00Z");
    expect(f.calls).toHaveLength(1);
  });

  it("a backoff day still waits for the prior 24-hour unknown-billing cooldown", async () => {
    const f = await daily(); f.setResponse({ ok: false, code: "provider_unavailable", credits: null });
    await f.tick("2027-08-14T23:07:00Z");
    await f.tick("2027-08-15T00:07:00Z"); await f.tick("2027-08-15T22:07:00Z");
    expect(f.calls).toHaveLength(1);
    await f.tick("2027-08-15T23:07:00Z");
    expect(f.calls).toHaveLength(2);
    expect((await db.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage")).rows).toEqual([
      { reserved_credits: 2, actual_credits: null, settled_at: null }, { reserved_credits: 2, actual_credits: null, settled_at: null },
    ]);
  });

  it.each(["unknown_billing", "midnight_backoff", "missed_due_day"])("the first later retry day consumes its backoff position after %s", async mode => {
    const f = await daily();
    if (mode === "unknown_billing") {
      f.setResponse({ ok: false, code: "provider_unavailable", credits: null });
      await f.tick("2027-08-14T23:07:00Z");
      f.setResponse({ ok: false, code: "source_http_429", credits: 0 });
      await f.tick("2027-08-15T23:07:00Z");
    } else if (mode === "midnight_backoff") {
      await f.tick("2027-08-14T23:59:30Z");
      await f.tick("2027-08-15T00:07:00Z");
    } else {
      for (const hour of [0, 1, 2]) expect((await f.tick(`2027-08-15T0${hour}:07:00Z`)).attempted).toBe(1);
      expect(f.calls).toHaveLength(3);
      await f.tick("2027-08-15T03:07:00Z");
      expect(f.calls).toHaveLength(3);
      await f.tick("2027-08-16T23:07:00Z");
      expect(f.calls).toHaveLength(4);
      await f.tick("2027-08-17T23:07:00Z");
      expect(f.calls).toHaveLength(4);
      await f.tick("2027-08-18T23:07:00Z");
      expect(f.calls).toHaveLength(5);
      return;
    }
    const before = f.calls.length;
    await f.tick("2027-08-16T23:07:00Z");
    expect(f.calls).toHaveLength(before);
    await f.tick("2027-08-17T23:07:00Z");
    expect(f.calls).toHaveLength(before + 1);
  });

  it("rights-pending sources are not checkable and create no failure or provider reservation", async () => {
    await registerSource(db, { ...publicPdf, sourceId: "blocked", canonicalUrl: "https://agency.example.gov/blocked",
      rights: "unknown", permissionNotes: "No permission granted", allowedHost: "agency.example.gov", allowedPath: "/blocked" });
    expect((await db.query("SELECT rights FROM rule_sources WHERE source_id='blocked'")).rows).toEqual([{ rights: "unknown" }]);
    let calls = 0, preflights = 0;
    const options = (at: string) => ({ now: new Date(at), env,
      preflight: async (source: Source) => { preflights++; return preflight(source); },
      ingestor: { kind: "memory", async fetch(): Promise<FetchResult> { calls++; throw new Error("Forbidden provider call"); } },
    } as const);
    const tick = (at: string) => runSourceRecrawlBatch(db, options(at));
    expect(await tick("2027-08-14T00:07:00Z")).toMatchObject({ attempted: 0, failed: 0 });
    expect(calls).toBe(0);
    expect((await db.query("SELECT state,error_code FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toEqual([]);
    await tick("2027-08-14T01:07:00Z"); await tick("2027-08-15T00:07:00Z");
    await expect(ingestSource(db, "blocked", { ...options("2027-08-15T00:07:00Z"), idempotencyKey: "direct-pending-refused" })).rejects.toThrow("rights_denied");
    expect(calls).toBe(0);
    expect(preflights).toBe(0);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toEqual([]);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([]);
  });

  it("an intervening admin check skips only the stale source and continues the batch", async () => {
    const a = await add("a"), b = await add("b"), c = await add("c");
    const now = new Date("2027-08-14T00:07:00Z"), calls: string[] = [];
    const ingestor: SourceIngestor = { kind: "memory", async fetch(row) {
      calls.push(row.sourceId);
      if (row.sourceId === a.sourceId) expect(await ingestSource(db, b.sourceId, { now, env: {}, preflight, idempotencyKey: "intervening-admin", ingestor: { kind: "memory", async fetch(source) { return evidence(source, now); } } })).toMatchObject({ status: "success" });
      return evidence(row, now);
    } };
    expect((await runSourceRecrawlBatch(db, { now, env, preflight, ingestor })).code).toBe("ok");
    expect(calls).toEqual([a.sourceId, c.sourceId]);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toHaveLength(3);
  });

  it("a crawl-delay deferral stays at the cursor and runs first next time", async () => {
    const prior = await add("000-prior");
    for (let index = 0; index < 9; index++) await add(`flow-${String(index).padStart(2, "0")}`);
    const now = new Date("2027-08-14T00:07:00Z"), calls: string[] = [];
    expect(await ingestSource(db, prior.sourceId, { now, env: {}, preflight, idempotencyKey: "host-prior", ingestor: { kind: "memory", async fetch(source) { return evidence(source, now); } } })).toMatchObject({ status: "success" });
    const tick = (at: Date) => runSourceRecrawlBatch(db, { now: at, env,
      preflight: async source => ({ ...await preflight(source), crawlDelayMs: source.sourceId === "flow-00" ? 5000 : 0 }),
      ingestor: { kind: "memory", async fetch(source) { calls.push(source.sourceId); return evidence(source, at); } },
    });
    await tick(now);
    const scan = (await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0];
    expect(JSON.parse(scan.cursor).after).toBe(prior.sourceId);
    const before = calls.length;
    await tick(new Date(now.getTime() + 3_600_000));
    expect(calls[before]).toBe("flow-00");
  });
  it("a shared rolling-limit deferral remains first in the next invocation", async () => {
    for (let index = 0; index < 9; index++) await add(`flow-${String(index).padStart(2, "0")}`);
    const now = new Date("2027-08-14T00:07:00Z"), calls: string[] = [];
    for (let index = 0; index < 8; index++) {
      const prior = await add(`zz-prior-${index}`);
      expect(await ingestSource(db, prior.sourceId, { now, env: {}, preflight, idempotencyKey: "prior-" + index,
        ingestor: { kind: "memory", async fetch(source) { return evidence(source, now); } },
      })).toMatchObject({ status: "success" });
    }
    const tick = (at: Date) => runSourceRecrawlBatch(db, { now: at, env, preflight,
      ingestor: { kind: "memory", async fetch(source) { calls.push(source.sourceId); return evidence(source, at); } },
    });
    expect(await tick(now)).toMatchObject({ postponed: 1, succeeded: 0 });
    expect(calls).toEqual([]);
    expect(JSON.parse((await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0].cursor).after).toBeNull();
    await tick(new Date(now.getTime() + 3_600_000));
    expect(calls[0]).toBe("flow-00");
  });

});
