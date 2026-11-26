import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSourceRecrawlBatch, type SourceRecrawlResult } from "@/lib/state-rules/recrawl";
import { registerSource } from "@/lib/state-rules/sources";
import type { SourceIngestor, FetchResult } from "@/lib/state-rules/source-types";
import type { Rule } from "@/lib/state-rules/model";
import { MemoryRuleAI } from "@/lib/state-rules/providers/memory-ai";
import { changeSource, sourceChangeFixture } from "./source-change-fixtures";
import { resetStorage } from "./storage-fixtures";
import { historicalDatabase } from "./storage-fixtures";
import { publicPdf } from "./source-fixtures";

describe("docs/specs/state-rules.md: scheduled public-source checks", () => {
  let db: PGlite;
  beforeAll(async () => { db = await historicalDatabase(); });
  afterAll(async () => { await db?.close(); });

  it("state-rules.md: July 1 inventory spreads across hourly rate-limited batches", async () => {
    const inventory = Array.from({ length: 60 }, (_, index) => `synthetic-july-${String(index).padStart(2, "0")}`);
    for (const sourceId of inventory) await registerSource(db, {
      ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`,
      allowedPath: `/${sourceId}`, maxPdfPages: 1,
    });
    // Even a successful June 30 check with a future interval deadline does not
    // discharge the additional July 1 check. These are isolated fake sources.
    await db.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2,health='healthy'", [new Date("2027-06-30T12:00:00Z"), new Date("2027-07-30T23:59:59Z")]);
    let now = new Date("2027-07-01T00:07:00Z");
    const starts: { sourceId: string; at: number }[] = [];
    const ingestor: SourceIngestor = { kind: "memory", async fetch(source) {
      starts.push({ sourceId: source.sourceId, at: now.getTime() });
      return { ok: true, evidence: {
        text: "Synthetic public evidence for the bounded scheduling test.\n", finalUrl: source.canonicalUrl,
        retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture",
        statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1,
      } };
    } };
    const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
    const attempted: number[] = [];
    for (let hour = 0; hour < 8; hour++) {
      now = new Date(`2027-07-01T${String(hour).padStart(2, "0")}:07:00Z`);
      const result = await runSourceRecrawlBatch(db, { now, env, ingestor,
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      });
      expect(result.code).toBe("ok");
      attempted.push(result.attempted);
      expect(starts).toHaveLength(Math.min((hour + 1) * 8, 60));
    }
    expect(attempted).toEqual([8, 8, 8, 8, 8, 8, 8, 4]);
    expect(starts.map(start => start.sourceId).sort()).toEqual(inventory);
    for (const start of starts) expect(starts.filter(other => other.at > start.at - 60_000 && other.at <= start.at)).toHaveLength(starts.at(-1)!.at === start.at ? 4 : 8);
    expect((await db.query("SELECT cursor FROM rule_jobs WHERE cursor IS NOT NULL")).rows.length).toBeGreaterThan(0);
    expect((await db.query("SELECT source_id FROM rule_sources WHERE last_success_at >= $1", [new Date("2027-07-01T00:00:00Z")])).rows).toHaveLength(60);
  });

  async function retryFixture(run: (value: { local: PGlite; tick: (hour: number) => Promise<SourceRecrawlResult>; calls: string[] }) => Promise<void>, failure: FetchResult, start = "2027-07-01T00:07:00Z") {
    const local = await historicalDatabase();
    const sourceId = "synthetic-retry";
    let now = new Date(start);
    const calls: string[] = [];
    try {
      await registerSource(local, { ...publicPdf, sourceId, maxPdfPages: 1 });
      await local.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2,health='healthy'", [new Date("2027-06-01T12:00:00Z"), new Date("2027-07-01T23:59:59Z")]);
      const ingestor: SourceIngestor = { kind: "memory", async fetch() { calls.push(now.toISOString()); return structuredClone(failure); } };
      const tick = (hour: number) => {
        now = new Date(new Date(start).getTime() + hour * 3_600_000);
        return runSourceRecrawlBatch(local, { now, ingestor,
          env: { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" },
          preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "pdf", crawlDelayMs: 0, robotsDecision: "allowed" }),
        });
      };
      await run({ local, tick, calls });
    } finally { await local.close(); }
  }

  it("a known zero-credit 429 can retry on a later invocation, at most three source attempts", async () => {
    await retryFixture(async ({ tick, calls }) => {
      await tick(0);
      await tick(1);
      await tick(2);
      await tick(3);
      expect(calls).toEqual(["2027-07-01T00:07:00.000Z", "2027-07-01T01:07:00.000Z", "2027-07-01T02:07:00.000Z"]);
    }, { ok: false, code: "provider_http_429", credits: 0 });
  });

  it("uncertain billing holds its reservation and waits 24 hours before a separately reserved retry", async () => {
    await retryFixture(async ({ local, tick, calls }) => {
      await tick(0);
      const before = (await local.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage")).rows;
      expect(before).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
      await tick(1);
      expect(calls).toHaveLength(1);
      expect((await local.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage")).rows).toEqual(before);
      await tick(24);
      expect(calls).toHaveLength(2);
      expect((await local.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage")).rows).toEqual([...before, ...before]);
    }, { ok: false, code: "provider_unavailable", credits: null });
  });

  it.each([0, null])("a permanent provider refusal does not become an automatic retry with credits %s", async credits => {
    await retryFixture(async ({ tick, calls }) => {
      await tick(0); await tick(1); await tick(24);
      expect(calls).toHaveLength(1);
    }, { ok: false, code: "invalid_provider_result", credits });
  });
  it("an exhausted June 30 interval cannot suppress the additional July 1 check", async () => {
    await retryFixture(async ({ local, tick, calls }) => {
      await local.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2", [new Date("2027-05-31T12:00:00Z"), new Date("2027-06-30T23:59:59Z")]);
      await tick(0); await tick(1); await tick(2); await tick(3);
      expect(calls).toHaveLength(3);
      expect((await local.query("SELECT state,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows).toEqual([{ state: "postponed", attempts: 3 }]);
      await tick(24);
      expect(calls).toHaveLength(4);
      expect((await local.query("SELECT idempotency_key FROM rule_jobs WHERE job_type='rule_source_recrawl' ORDER BY idempotency_key")).rows).toEqual([
        { idempotency_key: "synthetic-retry:2027-06-30" }, { idempotency_key: "synthetic-retry:2027-07-01" },
      ]);
    }, { ok: false, code: "provider_http_429", credits: 0 }, "2027-06-30T00:07:00Z");
  });

  it.each([0, null])("July 1 does not bypass a permanent June 30 failure with credits %s", async credits => {
    await retryFixture(async ({ local, tick, calls }) => {
      await local.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2", [new Date("2027-05-31T12:00:00Z"), new Date("2027-06-30T23:59:59Z")]);
      await tick(0); await tick(24); await tick(48);
      expect(calls).toHaveLength(1);
      expect((await local.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage")).rows).toMatchObject([
        { reserved_credits: 2, actual_credits: credits, ...(credits === null ? { settled_at: null } : {}) },
      ]);
    }, { ok: false, code: "invalid_provider_result", credits }, "2027-06-30T00:07:00Z");
  });

  it("a permanent failure still records both missed interval and July 1 audits without retrying", async () => {
    const local = await resetStorage();
    try {
      const fixture = await sourceChangeFixture(local);
      await local.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2", [new Date("2027-05-31T12:00:00Z"), new Date("2027-06-30T23:59:59Z")]);
      let calls = 0;
      const options = { now: new Date("2027-06-30T00:07:00Z"),
        env: { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-never-live", RULES_FIRECRAWL_CREDIT_CAP: "100" },
        ingestor: { kind: "memory" as const, async fetch(): Promise<FetchResult> { calls++; return { ok: false, code: "invalid_provider_result", credits: 0 }; } },
        preflight: async () => ({ finalUrl: fixture.source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const }),
      };
      await runSourceRecrawlBatch(local, options);
      options.now = new Date("2027-07-02T00:07:00Z");
      await runSourceRecrawlBatch(local, options);
      expect(calls).toBe(1);
      expect((await local.query("SELECT context->>'deadline' AS deadline FROM rule_review_items WHERE cause='source_overdue' ORDER BY context->>'deadline'")).rows).toEqual([
        { deadline: "2027-06-30T23:59:59.000Z" }, { deadline: "2027-07-01T23:59:59.000Z" },
      ]);
    } finally { await local.close(); }
  });

  it("an idle source batch checks a persisted retarget candidate under the independent monthly allowance", async () => {
    const local = await resetStorage();
    try {
      const fixture = await sourceChangeFixture(local);
      expect((await changeSource(local, fixture)).result.status).toBe("success");
      const candidate = (await local.query<{ candidate: Rule }>("SELECT candidate FROM rule_review_items WHERE cause='candidate'")).rows[0].candidate;
      const ai = new MemoryRuleAI({ candidate, result: "pass", findings: [], path: "anthropic_zdr" });
      const options = { now: new Date(), ai,
        env: { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-never-live", RULES_FIRECRAWL_CREDIT_CAP: "100", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "fixture-never-live", RULES_AI_MONTHLY_BUDGET_USD: "0" },
        ingestor: { kind: "memory" as const, async fetch(): Promise<FetchResult> { throw new Error("fresh source must not fetch"); } },
        preflight: async (source: { canonicalUrl: string }) => ({ finalUrl: source.canonicalUrl, kind: "html" as const, crawlDelayMs: 0, robotsDecision: "allowed" as const }),
      };
      expect((await runSourceRecrawlBatch(local, options)).attempted).toBe(0);
      expect(ai.calls).toEqual([]);
      expect((await local.query("SELECT result FROM rule_checks")).rows).toEqual([]);
      // A subsequent hourly invocation gets its own receipt; no owner identity,
      // drafting, or published-version mutation is involved.
      options.now = new Date(options.now.getTime() + 3_600_000);
      options.env.RULES_AI_MONTHLY_BUDGET_USD = "1";
      expect((await runSourceRecrawlBatch(local, options)).code).toBe("ok");
      expect(ai.calls.map(call => call.stage)).toEqual(["check"]);
      expect((await local.query("SELECT result FROM rule_checks")).rows).toEqual([{ result: "pass" }]);
      expect((await local.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check" }]);
      expect((await local.query("SELECT version FROM state_rule_versions")).rows).toEqual([{ version: 1 }]);
      expect((await local.query("SELECT budget_bucket FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([{ budget_bucket: "monthly" }]);
    } finally { await local.close(); }
  });

});
