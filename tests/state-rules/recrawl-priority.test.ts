import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch, type SourceRecrawlOptions } from "../../lib/state-rules/recrawl";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "never-live", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const day = 24 * 60 * 60 * 1000;

describe("docs/specs/state-rules.md review3: long robots delays cannot pin the inventory", () => {
  let db: PGlite;
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });

  it("dispatches at most two ready priority sources and six later inventory sources in the same run", async () => {
    const warmed = ["a-0", "b-0", "c-0"], waiting = ["a-1", "b-1", "c-1"];
    const inventory = Array.from({ length: 30 }, (_, index) => `z-${String(index).padStart(2, "0")}`);
    for (const sourceId of [...warmed, ...waiting, ...inventory]) {
      const allowedHost = sourceId.startsWith("z-") ? "inventory.example.gov" : `${sourceId[0]}.example.gov`;
      await registerSource(db, { ...publicPdf, sourceId, allowedHost, allowedPath: `/${sourceId}`, canonicalUrl: `https://${allowedHost}/${sourceId}`, maxPdfPages: 1 });
    }
    await db.query("UPDATE rule_sources SET last_success_at=$1,health='healthy'", [new Date("2027-06-30T12:00:00Z")]);
    const calls: string[] = [];
    const options = (now: Date): SourceRecrawlOptions => ({ now, env,
      preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: source.sourceId.startsWith("z-") ? 0 : day, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch(source) {
        calls.push(source.sourceId);
        return { ok: true, evidence: { text: "Synthetic priority source evidence.", finalUrl: source.canonicalUrl,
          retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200,
          contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } };
      } },
    });
    for (const sourceId of warmed) expect(await ingestSource(db, sourceId, {
      ...options(new Date("2027-07-01T00:00:00Z")), idempotencyKey: `warm-${sourceId}`,
    })).toMatchObject({ status: "success" });
    for (const hour of [0, 1]) expect(await runSourceRecrawlBatch(db, options(new Date(`2027-07-01T0${hour}:07:00Z`))))
      .toMatchObject({ code: "ok", attempted: 8 });
    expect((await db.query("SELECT source_id FROM rule_jobs WHERE job_type='rule_source_priority' AND state='pending' ORDER BY source_id")).rows)
      .toEqual(waiting.map(source_id => ({ source_id })));
    const before = calls.length;
    expect(await runSourceRecrawlBatch(db, options(new Date("2027-07-02T00:07:00Z"))))
      .toMatchObject({ code: "ok", attempted: 8, succeeded: 8 });
    const dispatched = calls.slice(before);
    expect(dispatched.filter(id => waiting.includes(id))).toHaveLength(2);
    expect(dispatched.filter(id => inventory.includes(id))).toHaveLength(6);
    expect(new Set(dispatched).size).toBe(8);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_priority' AND state='pending'")).rows).toHaveLength(1);
  });

  it("advances after two crawl-delay holds, retains skipped same-host priorities across invocations and leaves inventory six slots", async () => {
    const slow = ["a-0", "a-1", "a-2", "a-3"];
    const fresh = Array.from({ length: 30 }, (_, index) => `b-${String(index).padStart(2, "0")}`);
    for (const sourceId of [...slow, ...fresh]) {
      const allowedHost = sourceId.startsWith("a-") ? "slow.example.gov" : "other.example.gov";
      await registerSource(db, { ...publicPdf, sourceId, allowedHost, allowedPath: `/${sourceId}`, canonicalUrl: `https://${allowedHost}/${sourceId}`, maxPdfPages: 1 });
    }
    await db.query("UPDATE rule_sources SET last_success_at=$1,health='healthy'", [new Date("2027-06-30T12:00:00Z")]);
    const calls: { id: string; at: number }[] = [];
    const options = (now: Date): SourceRecrawlOptions => ({ now, env,
      preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: source.allowedHost === "slow.example.gov" ? day : 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch(source) {
        calls.push({ id: source.sourceId, at: now.getTime() });
        return { ok: true, evidence: { text: "Synthetic public source text.", finalUrl: source.canonicalUrl,
          retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200,
          contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } };
      } },
    });
    const midnight = new Date("2027-07-01T00:00:00Z");
    // A real successful dispatch establishes the robots clock; no SQL lease or
    // provider timestamps are manufactured to make the delay branch happen.
    expect(await ingestSource(db, "a-0", { ...options(midnight), idempotencyKey: "warm-slow-host" })).toMatchObject({ status: "success" });
    const scan = async () => JSON.parse((await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0].cursor);
    const first = await runSourceRecrawlBatch(db, options(new Date("2027-07-01T00:07:00Z")));
    expect(first).toMatchObject({ code: "ok", attempted: 8, postponed: 1, succeeded: 7 });
    expect((await scan()).after).toBe("a-0");
    const second = await runSourceRecrawlBatch(db, options(new Date("2027-07-01T01:07:00Z")));
    expect(second).toMatchObject({ code: "ok", attempted: 8, postponed: 1, succeeded: 7 });
    expect((await scan()).after).toBe("b-13");
    expect((await db.query("SELECT source_id FROM rule_jobs WHERE job_type='rule_source_priority' AND state='pending' ORDER BY source_id")).rows)
      .toEqual([{ source_id: "a-1" }, { source_id: "a-2" }, { source_id: "a-3" }]);

    const preflighted: string[] = [];
    const thirdInput = options(new Date("2027-07-01T02:07:00Z"));
    const prepare = thirdInput.preflight;
    thirdInput.preflight = async source => { preflighted.push(source.sourceId); return prepare(source); };
    expect(await runSourceRecrawlBatch(db, thirdInput)).toMatchObject({ code: "ok", attempted: 8 });
    expect(preflighted.filter(id => slow.includes(id)).length).toBeLessThanOrEqual(2);
    expect(preflighted.filter(id => fresh.includes(id)).length).toBeGreaterThanOrEqual(6);
    expect((await scan()).after).toMatch(/^b-/);
    for (const hour of [3, 4]) {
      const result = await runSourceRecrawlBatch(db, options(new Date(`2027-07-01T0${hour}:07:00Z`)));
      expect(result.code).toBe("ok");
      expect(result.attempted).toBeLessThanOrEqual(8);
    }
    expect(calls.filter(call => fresh.includes(call.id)).map(call => call.id)).toEqual(fresh);
    expect(calls.filter(call => slow.includes(call.id)).map(call => call.id)).toEqual(["a-0"]);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_priority' AND state='pending'")).rows).toHaveLength(3);
    const recovery = await runSourceRecrawlBatch(db, options(new Date("2027-07-02T00:07:00Z")));
    expect(recovery.code).toBe("ok");
    expect(recovery.attempted).toBeLessThanOrEqual(8);
    expect(calls.filter(call => slow.includes(call.id))).toHaveLength(2);
    expect(calls.filter(call => slow.includes(call.id))[1].at - midnight.getTime()).toBeGreaterThanOrEqual(day);
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_priority' AND state='pending'")).rows).toHaveLength(2);
    expect((await db.query("SELECT id FROM rule_usage WHERE settled_at IS NULL")).rows).toEqual([]);
  });
});
