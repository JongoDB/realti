import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { ingestSource } from "../../lib/state-rules/sources";
import { sourceChangeFixture } from "./source-change-fixtures";
import { resetStorage } from "./storage-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-only", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const limits = { maxBytes: 20_000_000, maxTextBytes: 1_000_000, maxPages: 50, timeoutMs: 30000 };
const rejected = { ok: false, code: "provider_account_unavailable", credits: 0 };

describe("docs/specs/state-rules.md review2 C: provider account failures do not fence sources", () => {
  it.each([401, 402, 403])("classifies outer HTTP %i as a rejected account condition without retaining its body", async status => {
    const ingestor = new FirecrawlSourceIngestor(env, async () => new Response("private account canary", { status }));
    const { publicPdf } = await import("./source-fixtures");
    expect(await ingestor.fetch(publicPdf, limits)).toEqual(rejected);
  });

  it.each([
    { success: false, code: "INSUFFICIENT_CREDITS", error: "private account canary" },
    { success: false, code: "QUOTA_EXCEEDED", error: "private account canary" },
    { success: false, error: "Insufficient credits to complete this request. private canary" },
    { success: false, error: "Credit limit exceeded. private canary" },
    { success: false, error: "Your monthly quota has been exceeded. private canary" },
  ])("stops for an explicit 429 credit/quota signal without echoing it: %j", async payload => {
    const { publicPdf } = await import("./source-fixtures");
    expect(await new FirecrawlSourceIngestor(env, async () => Response.json(payload, { status: 429 })).fetch(publicPdf, limits)).toEqual(rejected);
  });

  it.each([
    "private arbitrary canary", "{broken JSON", JSON.stringify({ success: false, error: "Rate limit exceeded. Please wait." }),
    JSON.stringify({ success: false, error: "Concurrency limit reached" }),
    JSON.stringify({ success: false, details: { quote: "Insufficient credits" }, error: "Rate limit exceeded" }),
  ])("keeps ordinary or unrecognized 429 rate limiting separate: %s", async body => {
    const { publicPdf } = await import("./source-fixtures");
    expect(await new FirecrawlSourceIngestor(env, async () => new Response(body, { status: 429 })).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_service_unavailable", credits: 0 });
  });

  it("bounds the quota error read and treats an oversized error as an ordinary rejected rate limit", async () => {
    const { publicPdf } = await import("./source-fixtures");
    expect(await new FirecrawlSourceIngestor(env, async () => new Response("x".repeat(17000), { status: 429 })).fetch(publicPdf, limits)).toEqual({ ok: false, code: "provider_service_unavailable", credits: 0 });
  });

  describe("ingestion accounting", () => {
    let db: PGlite;
    beforeEach(async () => { db = await resetStorage(); });
    afterEach(async () => { await db?.close(); });
    it.each([401, 402, 403, 429])("postpones outer HTTP %i with zero settled credits and retains source authority", async status => {
      const f = await sourceChangeFixture(db);
      const before = {
        observations: (await db.query("SELECT * FROM rule_source_observations")).rows,
        source: (await db.query("SELECT health,last_success_at,next_due_at FROM rule_sources")).rows,
        projections: (await db.query("SELECT * FROM rule_status_projection")).rows,
        reviews: (await db.query("SELECT * FROM rule_review_items")).rows,
      };
      const ingestor = new FirecrawlSourceIngestor(env, async () => status === 429 ? Response.json({ success: false, code: "QUOTA_EXCEEDED" }, { status }) : new Response("private account canary", { status }));
      expect(await ingestSource(db, f.sourceId, { env, now: new Date(), idempotencyKey: crypto.randomUUID(), ingestor,
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      })).toMatchObject({ status: "postponed", code: "provider_account_unavailable" });
      expect({
        observations: (await db.query("SELECT * FROM rule_source_observations")).rows,
        source: (await db.query("SELECT health,last_success_at,next_due_at FROM rule_sources")).rows,
        projections: (await db.query("SELECT * FROM rule_status_projection")).rows,
        reviews: (await db.query("SELECT * FROM rule_review_items")).rows,
      }).toEqual(before);
      expect((await db.query("SELECT state,error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ state: "postponed", error_code: "provider_account_unavailable" }]);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([{ actual_credits: 0, settled: true }]);
    });

    it("allows the same source to succeed immediately after a corrected key without billing cooldown", async () => {
      const f = await sourceChangeFixture(db);
      let requests = 0;
      const ingestor = new FirecrawlSourceIngestor(env, async () => {
        requests++;
        if (requests === 1) return new Response("private rejected key canary", { status: 403 });
        return Response.json({ success: true, data: { markdown: f.pack.sources[0].snapshots[0].text, metadata: {
          url: f.source.canonicalUrl, statusCode: 200, contentType: "text/html", creditsUsed: 1,
        } } });
      });
      const options = { env, now: new Date(), ingestor,
        preflight: async (source: typeof f.source) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const }),
      };
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "postponed", code: "provider_account_unavailable" });
      expect(requests).toBe(1);
      expect(await ingestSource(db, f.sourceId, { ...options, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: "success" });
      expect(requests).toBe(2);
      expect((await db.query("SELECT health FROM rule_sources")).rows).toEqual([{ health: "healthy" }]);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage ORDER BY actual_credits")).rows).toEqual([{ actual_credits: 0, settled: true }, { actual_credits: 1, settled: true }]);
      expect((await db.query("SELECT id FROM rule_review_items")).rows).toEqual([]);
      expect((await db.query("SELECT status FROM rule_source_observations WHERE status='failure'")).rows).toEqual([]);
    });

    it("keeps a target-site 403 as a source failure with billed usage", async () => {
      const f = await sourceChangeFixture(db);
      const ingestor = new FirecrawlSourceIngestor(env, async () => Response.json({ success: true, data: { markdown: "Forbidden", metadata: {
        url: f.source.canonicalUrl, statusCode: 403, contentType: "text/html", creditsUsed: 1,
      } } }));
      expect(await ingestSource(db, f.sourceId, { env, now: new Date(), idempotencyKey: crypto.randomUUID(), ingestor,
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      })).toMatchObject({ status: "failure", code: "source_http_error" });
      expect((await db.query("SELECT health FROM rule_sources")).rows).toEqual([{ health: "failed" }]);
      expect((await db.query("SELECT actual_credits,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([{ actual_credits: 1, settled: true }]);
    });
  });
});
