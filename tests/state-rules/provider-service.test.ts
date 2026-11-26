import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { ingestSource } from "../../lib/state-rules/sources";
import { publicPdf } from "./source-fixtures";
import { sourceChangeFixture } from "./source-change-fixtures";
import { resetStorage } from "./storage-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-only", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const limits = { maxBytes: 20_000_000, maxTextBytes: 1_000_000, maxPages: 50, timeoutMs: 30000 };
const serviceStatuses = [429, 500, 501, 502, 503, 504, 505, 599];

describe("docs/specs/state-rules.md review3: provider service deferrals and scrape timeouts", () => {
  it.each(serviceStatuses)("classifies outer HTTP %i as a zero-credit provider service deferral", async status => {
    expect(await new FirecrawlSourceIngestor(env, async () => new Response("private provider canary", { status })).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_service_unavailable", credits: 0 });
  });

  it.each(["plain timeout canary", JSON.stringify({ success: false, code: "SCRAPE_TIMEOUT", error: "private timeout canary" })])("classifies an explicit 408 as a zero-credit request timeout: %s", async body => {
    expect(await new FirecrawlSourceIngestor(env, async () => new Response(body, { status: 408 })).fetch(publicPdf, limits)).toEqual({ ok: false, code: "request_timeout", credits: 0 });
  });

  it.each([
    [408, "request_timeout"], [503, "provider_service_unavailable"], [401, "provider_account_unavailable"],
  ] as const)("retains known HTTP %i classification when cancelling its errored body rejects", async (status, code) => {
    const response = new Response(new ReadableStream({ start(controller) { controller.error(new Error("private cleanup failure canary")); } }), { status });
    expect(await new FirecrawlSourceIngestor(env, async () => response).fetch(publicPdf, limits)).toEqual({ ok: false, code, credits: 0 });
  });

  it.each([[400, 0], [404, null]] as const)("retains permanent HTTP %i classification and its billing disposition after cleanup failure", async (status, credits) => {
    const response = new Response(new ReadableStream({ start(controller) { controller.error(new Error("private cleanup failure canary")); } }), { status });
    expect(await new FirecrawlSourceIngestor(env, async () => response).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_http_error", credits });
  });

  it("keeps a successful HTTP response with an unreadable body uncertain", async () => {
    const response = new Response(new ReadableStream({ start(controller) { controller.error(new Error("private unreadable response canary")); } }));
    expect(await new FirecrawlSourceIngestor(env, async () => response).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_unavailable", credits: null });
  });

  it.each([429, 500, 502, 503, 504])("retains billed source HTTP %i returned inside document metadata", async statusCode => {
    expect(await new FirecrawlSourceIngestor(env, async () => Response.json({ success: true, data: {
      markdown: "private target error canary", metadata: { url: publicPdf.canonicalUrl, statusCode, contentType: "application/pdf", creditsUsed: 2 },
    } })).fetch(publicPdf, limits)).toEqual({ ok: false, code: statusCode === 429 ? "source_http_429" : "source_http_5xx", credits: 2 });
  });

  it("retains uncertain billing when the transport fails without an HTTP result", async () => {
    expect(await new FirecrawlSourceIngestor(env, async () => { throw new Error("private transport canary"); }).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_unavailable", credits: null });
  });

  describe("source authority and settlement", () => {
    let db: PGlite;
    beforeEach(async () => { db = await resetStorage(); });
    afterEach(async () => { await db?.close(); });

    it.each([408, ...serviceStatuses])("defers outer HTTP %i without changing source health, evidence or rule authority", async status => {
      const f = await sourceChangeFixture(db);
      const before = {
        source: (await db.query("SELECT health,last_success_at,next_due_at FROM rule_sources")).rows,
        observations: (await db.query("SELECT * FROM rule_source_observations")).rows,
        projections: (await db.query("SELECT * FROM rule_status_projection")).rows,
        reviews: (await db.query("SELECT * FROM rule_review_items")).rows,
      };
      let calls = 0;
      const ingestor = new FirecrawlSourceIngestor(env, async () => { calls++; return new Response("private provider canary", { status }); });
      expect(await ingestSource(db, f.sourceId, { env, now: new Date(), idempotencyKey: crypto.randomUUID(), ingestor,
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      })).toMatchObject({ status: "postponed", code: status === 408 ? "request_timeout" : "provider_service_unavailable" });
      expect(calls).toBe(1);
      expect({
        source: (await db.query("SELECT health,last_success_at,next_due_at FROM rule_sources")).rows,
        observations: (await db.query("SELECT * FROM rule_source_observations")).rows,
        projections: (await db.query("SELECT * FROM rule_status_projection")).rows,
        reviews: (await db.query("SELECT * FROM rule_review_items")).rows,
      }).toEqual(before);
      expect((await db.query("SELECT state,error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ state: "postponed", error_code: status === 408 ? "request_timeout" : "provider_service_unavailable" }]);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([{ actual_credits: 0, settled: true }]);
    });

    it("retries a source after a 408 without an owner billing settlement", async () => {
      const f = await sourceChangeFixture(db);
      let calls = 0;
      const ingestor = new FirecrawlSourceIngestor(env, async () => {
        calls++;
        if (calls === 1) return Response.json({ success: false, code: "SCRAPE_TIMEOUT", error: "private timeout canary" }, { status: 408 });
        return Response.json({ success: true, data: { markdown: f.pack.sources[0].snapshots[0].text, metadata: {
          url: f.source.canonicalUrl, statusCode: 200, contentType: "text/html", creditsUsed: 1,
        } } });
      });
      const options = { env, now: new Date(), ingestor,
        preflight: async (source: typeof f.source) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const }),
      };
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "postponed", code: "request_timeout" });
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "success" });
      expect(calls).toBe(2);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage ORDER BY actual_credits")).rows).toEqual([{ actual_credits: 0, settled: true }, { actual_credits: 1, settled: true }]);
      expect((await db.query("SELECT id FROM rule_review_items")).rows).toEqual([]);
    });

    it("keeps a legacy provider_http_429 result postponed without a source health failure", async () => {
      const f = await sourceChangeFixture(db);
      expect(await ingestSource(db, f.sourceId, { env: {}, now: new Date(), idempotencyKey: crypto.randomUUID(),
        ingestor: { kind: "memory", async fetch() { return { ok: false, code: "provider_http_429", credits: 0 }; } },
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      })).toMatchObject({ status: "postponed", code: "provider_http_429" });
      expect((await db.query("SELECT health FROM rule_sources")).rows).toEqual([{ health: "healthy" }]);
      expect((await db.query("SELECT id FROM rule_source_observations WHERE status='failure'")).rows).toEqual([]);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([{ actual_credits: 0, settled: true }]);
    });

    it("keeps a transport failure uncertain and enforces the existing billing cooldown", async () => {
      const f = await sourceChangeFixture(db);
      let calls = 0;
      const ingestor = new FirecrawlSourceIngestor(env, async () => { calls++; throw new Error("private transport canary"); });
      const options = { env, now: new Date(), ingestor,
        preflight: async (source: typeof f.source) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const }),
      };
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "failure", code: "provider_unavailable" });
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "postponed", code: "billing_cooldown" });
      expect(calls).toBe(1);
      expect((await db.query("SELECT actual_credits,settled_at FROM rule_usage")).rows).toEqual([{ actual_credits: null, settled_at: null }]);
    });
  });
});
