import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { registerSource } from "../../lib/state-rules/sources";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "never-live", RULES_FIRECRAWL_CREDIT_CAP: "1000" };

describe("docs/specs/state-rules.md review3: a provider outage stops the batch, not its sources", () => {
  let db: PGlite;
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });

  it.each([429, 503, "legacy429"] as const)("stops after one %s dispatch, settles known zero spend and resumes after recovery", async failure => {
    for (let index = 0; index < 3; index++) {
      const sourceId = `outage-${index}`;
      await registerSource(db, { ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`, allowedPath: `/${sourceId}`, maxPdfPages: 1 });
    }
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1", [new Date("2027-06-30T12:00:00Z")]);
    let unavailable = true, calls = 0;
    const adapter = new FirecrawlSourceIngestor(env, async (_url, init) => {
      calls++;
      if (unavailable) return new Response("Synthetic provider outage", { status: failure === "legacy429" ? 429 : failure });
      const body = JSON.parse(String(init?.body));
      return Response.json({ success: true, data: { markdown: "Synthetic public source text.", metadata: {
        url: body.url, statusCode: 200, contentType: "text/html", creditsUsed: 1,
      } } });
    });
    const tick = (now: Date) => runSourceRecrawlBatch(db, { now, env,
      preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", fetch: async (source, limits) => {
        if (failure === "legacy429" && unavailable) { calls++; return { ok: false, code: "provider_http_429", credits: 0 }; }
        return adapter.fetch(source, limits);
      } },
    });
    for (const hour of [0, 1]) {
      expect(await tick(new Date(`2027-07-01T0${hour}:07:00Z`))).toMatchObject({ code: "provider_unavailable", attempted: 1, postponed: 1, failed: 0 });
      expect(calls).toBe(hour + 1);
      expect((await db.query("SELECT attempts FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toEqual([{ attempts: 0 }]);
      const cursor = (await db.query<{ cursor: string }>("SELECT cursor FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows[0];
      expect(JSON.parse(cursor.cursor)).toMatchObject({ firstAttemptDay: null, consecutiveFailures: 0, dayAttempts: 0 });
    }
    expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([
      { actual_credits: 0, settled: true }, { actual_credits: 0, settled: true },
    ]);
    expect((await db.query("SELECT health FROM rule_sources ORDER BY source_id")).rows).toEqual([
      { health: "healthy" }, { health: "healthy" }, { health: "healthy" },
    ]);
    expect((await db.query("SELECT id FROM rule_source_observations WHERE status='failure'")).rows).toEqual([]);
    unavailable = false;
    expect(await tick(new Date("2027-07-01T02:07:00Z"))).toMatchObject({ code: "ok", attempted: 3, succeeded: 3 });
    expect(calls).toBe(5);
  });
});
