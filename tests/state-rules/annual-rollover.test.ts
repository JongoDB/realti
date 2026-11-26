import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import type { FetchResult } from "../../lib/state-rules/source-types";
import { oldSourceText, sourceChangeFixture } from "./source-change-fixtures";
import { resetStorage } from "./storage-fixtures";

let db: PGlite;

describe("docs/specs/state-rules.md: independent annual source checks across years", () => {
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { await db?.close(); });

  it("an exhausted 2026 annual check cannot suppress 2027 or erase either missed annual audit", async () => {
    const fixture = await sourceChangeFixture(db);
    await db.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2", [
      new Date("2026-05-31T12:00:00Z"), new Date("2026-06-30T23:59:59Z"),
    ]);
    const calls: string[] = [];
    let beforeRecovery: unknown;
    const tick = (now: Date) => runSourceRecrawlBatch(db, {
      now,
      env: { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" },
      preflight: async () => ({ finalUrl: fixture.source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch(): Promise<FetchResult> {
        calls.push(now.toISOString());
        if (calls.length <= 3) return { ok: false, code: "provider_http_429", credits: 0 };
        beforeRecovery = (await db.query("SELECT context->>'deadline' AS deadline FROM rule_review_items WHERE cause='source_overdue' ORDER BY context->>'deadline'")).rows;
        return { ok: true, evidence: {
          text: oldSourceText, finalUrl: fixture.source.canonicalUrl, retrievedAt: now.toISOString(),
          providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html",
          numPages: null, totalPages: null, pages: [], credits: 1,
        } };
      } },
    });
    for (const hour of [0, 1, 2]) {
      expect(await tick(new Date(`2026-07-01T0${hour}:07:00Z`))).toMatchObject({ code: "ok", attempted: 1, failed: 1 });
    }
    expect((await db.query("SELECT idempotency_key,state,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl'")).rows)
      .toEqual([{ idempotency_key: `${fixture.sourceId}:2026-07-01`, state: "postponed", attempts: 3 }]);
    expect(await tick(new Date("2026-07-01T03:07:00Z"))).toMatchObject({ code: "ok", attempted: 0 });
    expect(calls).toHaveLength(3);

    expect(await tick(new Date("2027-07-02T00:07:00Z"))).toMatchObject({ code: "ok", attempted: 1, succeeded: 1 });
    expect(calls).toEqual([
      "2026-07-01T00:07:00.000Z", "2026-07-01T01:07:00.000Z", "2026-07-01T02:07:00.000Z", "2027-07-02T00:07:00.000Z",
    ]);
    expect((await db.query("SELECT idempotency_key,state,attempts FROM rule_jobs WHERE job_type='rule_source_recrawl' ORDER BY idempotency_key")).rows)
      .toEqual([
        { idempotency_key: `${fixture.sourceId}:2026-07-01`, state: "succeeded", attempts: 3 },
        // July 2 is the first actual check day: it uses the annual root's
        // catch-up allowance rather than a one-attempt later retry receipt.
        { idempotency_key: `${fixture.sourceId}:2027-07-01`, state: "succeeded", attempts: 1 },
      ]);
    const deadlines = [
      { deadline: "2026-06-30T23:59:59.000Z" }, { deadline: "2026-07-01T23:59:59.000Z" }, { deadline: "2027-07-01T23:59:59.000Z" },
    ];
    expect(beforeRecovery).toEqual(deadlines);
    expect((await db.query("SELECT context->>'deadline' AS deadline FROM rule_review_items WHERE cause='source_overdue' ORDER BY context->>'deadline'")).rows).toEqual(deadlines);
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check" }]);
    expect(await tick(new Date("2027-07-03T00:07:00Z"))).toMatchObject({ code: "ok", attempted: 0 });
    expect(calls).toHaveLength(4);
    expect((await db.query("SELECT context->>'deadline' AS deadline FROM rule_review_items WHERE cause='source_overdue' ORDER BY context->>'deadline'")).rows).toEqual(deadlines);
  });
});
