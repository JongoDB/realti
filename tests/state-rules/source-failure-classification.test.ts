import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { createPreflight } from "../../lib/state-rules/source-preflight";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import { IngestionError, type FetchEvidence } from "../../lib/state-rules/source-types";
import { fixturePreflight, pdfResult, publicPdf } from "./source-fixtures";
import { resetStorage } from "./storage-fixtures";

const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-only", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const limits = { maxBytes: 20_000_000, maxTextBytes: 1_000_000, maxPages: 50, timeoutMs: 30000 };
const statuses = [429, 500, 501, 502, 503, 504, 505, 599, 400, 401, 402, 403, 404, 408, 410, 422, 451];
const sourceCode = (status: number) => status === 429 ? "source_http_429" : status >= 500 ? "source_http_5xx" : "source_http_error";
const evidence: FetchEvidence = pdfResult.ok ? pdfResult.evidence : (() => { throw new Error("fixture"); })();

describe("docs/specs/state-rules.md I1: safe transient source failure codes", () => {
  it.each(statuses)("preserves source HTTP %i reported by Firecrawl without echoing its error", async status => {
    const result = await new FirecrawlSourceIngestor(env, async () => Response.json({ success: true, data: {
      markdown: "private error body canary", metadata: { url: publicPdf.canonicalUrl, statusCode: status, contentType: "application/pdf", error: "private metadata canary", creditsUsed: 2 },
    } })).fetch(publicPdf, limits);
    expect(result).toEqual({ ok: false, code: sourceCode(status), credits: 2 });
  });

  it.each(statuses)("classifies provider HTTP %i without retaining any response body", async status => {
    expect(await new FirecrawlSourceIngestor(env, async () => new Response("private provider error canary", { status })).fetch(publicPdf, limits)).toEqual({
      ok: false, code: status === 429 || status >= 500 ? "provider_service_unavailable" : [401,402,403].includes(status) ? "provider_account_unavailable" : status === 408 ? "request_timeout" : "provider_http_error",
      credits: [400, 401, 402, 403, 408, 429].includes(status) || status >= 500 ? 0 : null,
    });
  });

  it.each(statuses)("preserves HTTP %i during headers-only preflight", async status => {
    const preflight = createPreflight(async url => new Response(null, { status: url.pathname === "/robots.txt" ? 404 : status }));
    await expect(preflight(publicPdf)).rejects.toMatchObject({ code: sourceCode(status) });
  });

  it("classifies an unqualified provider source error as transient without persisting its message", async () => {
    expect(await new FirecrawlSourceIngestor(env, async () => Response.json({ success: true, data: {
      markdown: "private error canary", metadata: { url: publicPdf.canonicalUrl, statusCode: 200, contentType: "application/pdf", error: "private metadata canary", creditsUsed: 2 },
    } })).fetch(publicPdf, limits)).toEqual({ ok: false, code: "source_error_page", credits: 2 });
  });

  it("keeps a malformed provider envelope in the validation failure class", async () => {
    expect(await new FirecrawlSourceIngestor(env, async () => new Response("private malformed envelope canary")).fetch(publicPdf, limits)).toEqual({ ok: false, code: "invalid_provider_result", credits: null });
  });

  describe("ingestion never adopts failed evidence and retains fixed failure codes", () => {
    let db: PGlite;
    beforeEach(async () => { db = await resetStorage(); await registerSource(db, publicPdf); });
    afterEach(async () => { await db?.close(); });
    async function ingest(override: Partial<FetchEvidence> = {}, fail?: Error) {
      return ingestSource(db, publicPdf.sourceId, {
        env: {}, now: new Date(), idempotencyKey: crypto.randomUUID(), preflight: fixturePreflight,
        ingestor: { kind: "memory", async fetch() { if (fail) throw fail; return { ok: true, evidence: { ...evidence, ...override } }; } },
      });
    }

    it.each(statuses)("preserves source HTTP %i even for ingestors returning evidence", async statusCode => {
      expect(await ingest({ statusCode })).toMatchObject({ status: "failure", code: sourceCode(statusCode) });
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: sourceCode(statusCode) }]);
      expect((await db.query("SELECT hash FROM rule_source_snapshots")).rows).toEqual([]);
    });

    it.each(["# 500 Internal Server Error", "502 Bad Gateway", "# 503 Service Unavailable", "Bad Gateway", "Service Unavailable", "504 Gateway Timeout"])("keeps a temporary error page retryable: %s", async text => {
      expect(await ingest({ text })).toMatchObject({ status: "failure", code: "source_error_page" });
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: "source_error_page" }]);
      expect((await db.query("SELECT hash FROM rule_source_snapshots")).rows).toEqual([]);
    });

    it.each(["# Sign in", "CAPTCHA: verify you are human", "# 404 Not Found", "Access denied"])("keeps access/validation rejection distinct: %s", async text => {
      expect(await ingest({ text })).toMatchObject({ status: "failure", code: "blocked_content" });
    });

    it.each(["rights_denied", "robots_denied", "invalid_metadata", "request_timeout"])("retains the fixed %s classification", async code => {
      expect(await ingest({}, new IngestionError(code))).toMatchObject({ status: code === "request_timeout" ? "postponed" : "failure", code });
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: code }]);
    });

    it("uses a fixed internal-error code without retaining the thrown message", async () => {
      expect(await ingest({}, new Error("private internal database canary"))).toMatchObject({ status: "failure", code: "ingestion_failed" });
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: "ingestion_failed" }]);
    });

    it("reports a lost publication lease without adopting evidence or discarding known usage", async () => {
      const result = await ingestSource(db, publicPdf.sourceId, {
        env: {}, now: new Date(), idempotencyKey: crypto.randomUUID(), preflight: fixturePreflight,
        ingestor: { kind: "memory", async fetch() {
          await db.query("UPDATE rule_jobs SET state='failed' WHERE job_type='ingest'");
          return { ok: true, evidence };
        } },
      });
      expect(result).toMatchObject({ status: "failure", code: "lease_lost" });
      expect((await db.query("SELECT hash FROM rule_source_snapshots")).rows).toEqual([]);
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: "lease_lost" }]);
      expect((await db.query("SELECT actual_credits FROM rule_usage")).rows).toEqual([{ actual_credits: 2 }]);
    });

    it("classifies a publication lock failure as internal and rolls back evidence while settling known usage", async () => {
      const connection = { async query<T>(statement: string, params?: unknown[]) {
        if (statement.includes("INSERT INTO rule_source_snapshots")) throw Object.assign(new Error("private lock error canary"), { code: "55P03" });
        return db.query<T>(statement, params);
      } };
      expect(await ingestSource(connection, publicPdf.sourceId, {
        env: {}, now: new Date(), idempotencyKey: crypto.randomUUID(), preflight: fixturePreflight,
        ingestor: { kind: "memory", async fetch() { return { ok: true, evidence }; } },
      })).toMatchObject({ status: "failure", code: "ingestion_failed" });
      expect((await db.query("SELECT hash FROM rule_source_snapshots")).rows).toEqual([]);
      expect((await db.query("SELECT error_code FROM rule_jobs WHERE job_type='ingest'")).rows).toEqual([{ error_code: "ingestion_failed" }]);
      expect((await db.query("SELECT actual_credits FROM rule_usage")).rows).toEqual([{ actual_credits: 2 }]);
    });
  });
});
