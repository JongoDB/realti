import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { registerSource } from "../../lib/state-rules/sources";
import type { Source } from "../../lib/state-rules/source-types";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "never-live", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
describe("docs/specs/state-rules.md — deferred hosts do not block other hosts", () => {
  let db: PGlite;
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });
  it("checks one delayed A and all six B sources, retaining the first deferred A for the next July invocation", async () => {
    for (const host of ["a", "b"]) for (let n = 0; n < 6; n++) {
      const sourceId = `${host}-${n}`, allowedHost = `${host}.example.gov`;
      await registerSource(db, { ...publicPdf, sourceId, allowedHost, allowedPath: `/${sourceId}`, canonicalUrl: `https://${allowedHost}/${sourceId}`, maxPdfPages: 1 });
      await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$2,next_due_at=$3 WHERE source_id=$1", [sourceId, new Date("2027-06-30T12:00:00Z"), new Date("2027-07-30T23:59:59Z")]);
    }
    const calls: string[] = [];
    const tick = (now: Date) => runSourceRecrawlBatch(db, { now, env,
      preflight: async (source: Source) => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: source.allowedHost === "a.example.gov" ? 5000 : 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch(source) { calls.push(source.sourceId); return { ok: true, evidence: {
        text: "Synthetic public source text.", finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1,
      } }; } },
    });
    expect(await tick(new Date("2027-07-01T00:07:00Z"))).toMatchObject({ code: "ok", attempted: 8, succeeded: 7, postponed: 1 });
    expect(calls).toEqual(["a-0", "b-0", "b-1", "b-2", "b-3", "b-4", "b-5"]);
    const cursor = (await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_scan'")).rows[0];
    expect(JSON.parse(cursor.cursor).after).toBe("a-0");
    const before = calls.length;
    await tick(new Date("2027-07-01T01:07:00Z"));
    expect(calls[before]).toBe("a-1");
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type='ingest' AND started_at=$1", [new Date("2027-07-01T00:07:00Z")])).rows).toHaveLength(7);
  });
  it("stops a provider account failure after one dispatch without consuming source allowance, then checks normally after recovery", async () => {
    for (let n = 0; n < 3; n++) {
      const sourceId = `account-${n}`;
      await registerSource(db, { ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`, allowedPath: `/${sourceId}`, maxPdfPages: 1 });
      await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$2,next_due_at=$3 WHERE source_id=$1", [sourceId, new Date("2027-06-30T12:00:00Z"), new Date("2027-07-30T23:59:59Z")]);
    }
    let unavailable = true;
    const calls: string[] = [];
    const tick = (now: Date) => runSourceRecrawlBatch(db, { now, env,
      preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch(source) {
        calls.push(source.sourceId);
        if (unavailable) return { ok: false, code: "provider_account_unavailable", credits: 0 };
        return { ok: true, evidence: { text: "Synthetic public source text.", finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } };
      } },
    });
    expect(await tick(new Date("2027-07-01T00:07:00Z"))).toMatchObject({ code: "provider_unavailable", attempted: 1, postponed: 1, failed: 0 });
    expect(calls).toEqual(["account-0"]);
    expect((await db.query("SELECT attempts FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toEqual([{ attempts: 0 }]);
    expect((await db.query("SELECT health FROM rule_sources ORDER BY source_id")).rows).toEqual([{ health: "healthy" }, { health: "healthy" }, { health: "healthy" }]);
    unavailable = false;
    expect(await tick(new Date("2027-07-01T01:07:00Z"))).toMatchObject({ code: "ok", succeeded: 3 });
    expect(calls).toEqual(["account-0", "account-0", "account-1", "account-2"]);
  });
});
