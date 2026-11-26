import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { hostDelay, reserveIngestion, settleIngestion } from "../../lib/state-rules/jobs";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import { beginRecrawlAttempt } from "../../lib/state-rules/recrawl-attempts";
import { MemorySourceIngestor } from "../../lib/state-rules/providers/memory";
import { historicalDatabase } from "./storage-fixtures";
import { fixturePreflight, pdfResult, publicPdf } from "./source-fixtures";

let db: PGlite;
const now = new Date("2026-07-01T00:07:00Z");

describe("docs/specs/state-rules.md: shared ingestion admission", () => {
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });

  async function reserve(index: number, at = now) {
    const source = {
      ...publicPdf,
      sourceId: `admission-${index}`,
      canonicalUrl: `https://agency-${index}.example.gov/law.pdf`,
      allowedHost: `agency-${index}.example.gov`,
      maxPdfPages: 1,
    };
    await registerSource(db, source);
    const reservation = await reserveIngestion(db, source, `${index % 2 ? "admin" : "scheduled"}:${index}`, 2, 1000, false, at);
    if (!reservation.ok) throw new Error(reservation.code);
    return { source, jobId: reservation.jobId };
  }

  async function unstarted(jobId: string) {
    expect((await db.query("SELECT started_at FROM rule_jobs WHERE id=$1", [jobId])).rows).toEqual([{ started_at: null }]);
  }

  it("rejects a ninth cross-host admin/scheduled start until the rolling 60-second boundary", async () => {
    for (let index = 0; index < 8; index++) {
      const attempt = await reserve(index);
      expect(await hostDelay(db, attempt.source, attempt.jobId, 0, now)).toBe(false);
      await settleIngestion(db, attempt.jobId, 2, "succeeded", null, now);
    }
    const ninth = await reserve(8);
    await expect(hostDelay(db, ninth.source, ninth.jobId, 0, now)).rejects.toMatchObject({ code: "rate_limited" });
    await unstarted(ninth.jobId);
    await expect(hostDelay(db, ninth.source, ninth.jobId, 0, new Date("2026-07-01T00:07:59.999Z"))).rejects.toMatchObject({ code: "rate_limited" });
    await unstarted(ninth.jobId);
    expect(await hostDelay(db, ninth.source, ninth.jobId, 0, new Date("2026-07-01T00:08:00Z"))).toBe(false);
    expect((await db.query("SELECT id FROM rule_jobs WHERE started_at IS NOT NULL")).rows).toHaveLength(9);
  });

  it("rejects a third leased started attempt across hosts and admits it after one finishes", async () => {
    const first = await reserve(0);
    const second = await reserve(1);
    const third = await reserve(2);
    expect(await hostDelay(db, first.source, first.jobId, 0, now)).toBe(false);
    expect(await hostDelay(db, second.source, second.jobId, 0, now)).toBe(false);
    await expect(hostDelay(db, third.source, third.jobId, 0, now)).rejects.toMatchObject({ code: "concurrency_limited" });
    await unstarted(third.jobId);
    await settleIngestion(db, first.jobId, 2, "succeeded", null, now);
    expect(await hostDelay(db, third.source, third.jobId, 0, now)).toBe(false);
    expect((await db.query("SELECT id FROM rule_jobs WHERE state='leased' AND started_at IS NOT NULL AND lease_until>$1", [now])).rows).toHaveLength(2);
  });

  it("expired leases stop occupying concurrency without refunding uncertain reserved usage", async () => {
    const expired = await reserve(0, new Date("2026-07-01T00:05:00Z"));
    expect(await hostDelay(db, expired.source, expired.jobId, 0, new Date("2026-07-01T00:05:00Z"))).toBe(false);
    const first = await reserve(1);
    const second = await reserve(2);
    expect(await hostDelay(db, first.source, first.jobId, 0, now)).toBe(false);
    expect(await hostDelay(db, second.source, second.jobId, 0, now)).toBe(false);
    expect((await db.query("SELECT reserved_credits,actual_credits,settled_at FROM rule_usage WHERE job_id=$1", [expired.jobId])).rows)
      .toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
  });

  it("a scheduled parent neither blocks its provider child nor contributes crawl-delay or ingestion expiry", async () => {
    await registerSource(db, publicPdf);
    const parent = await beginRecrawlAttempt(db, publicPdf.sourceId, "2026-07-01", now);
    if (!parent) throw new Error("Expected a scheduled attempt");
    const ingestor = new MemorySourceIngestor(pdfResult);
    const options = {
      ingestor, now, env: {}, idempotencyKey: parent.key,
      preflight: async () => ({ finalUrl: publicPdf.canonicalUrl, kind: "pdf" as const, crawlDelayMs: 5000, robotsDecision: "allowed" as const }),
    };
    expect(await ingestSource(db, publicPdf.sourceId, options)).toMatchObject({ status: "success" });
    expect(ingestor.calls).toHaveLength(1);
    const expiredAt = new Date("2026-07-01T00:10:00Z");
    expect(await ingestSource(db, publicPdf.sourceId, { ...options, now: expiredAt, idempotencyKey: "admin:after-parent-lease" }))
      .toMatchObject({ status: "success" });
    expect(ingestor.calls).toHaveLength(2);
    // Only the scheduler owns recovery of its parent, even after lease expiry.
    expect((await db.query<{ state: string; lease_until: Date; error_code: string | null }>(
      "SELECT state,lease_until,error_code FROM rule_jobs WHERE id=$1", [parent.id],
    )).rows).toEqual([{ state: "leased", lease_until: expiredAt, error_code: null }]);
  });

  it.each([
    { code: "rate_limited", prior: 8, complete: true },
    { code: "concurrency_limited", prior: 2, complete: false },
  ])("$code postpones public ingestion without HTTP, health damage or unused reserved spend", async ({ code, prior, complete }) => {
    for (let index = 0; index < prior; index++) {
      const attempt = await reserve(index);
      expect(await hostDelay(db, attempt.source, attempt.jobId, 0, now)).toBe(false);
      if (complete) await settleIngestion(db, attempt.jobId, 2, "succeeded", null, now);
    }
    const source = { ...publicPdf, sourceId: "waiting", maxPdfPages: 1 };
    await registerSource(db, source);
    const ingestor = new MemorySourceIngestor(pdfResult);
    const result = await ingestSource(db, source.sourceId, {
      ingestor, preflight: fixturePreflight, now, env: {}, idempotencyKey: "scheduled:waiting",
    });
    expect(result).toMatchObject({ status: "postponed", code });
    expect(ingestor.calls).toHaveLength(0);
    expect((await db.query("SELECT state,started_at,error_code FROM rule_jobs WHERE id=$1", [result.jobId])).rows)
      .toEqual([{ state: "postponed", started_at: null, error_code: code }]);
    const usage = (await db.query<{ reserved_credits: number; actual_credits: number; settled_at: Date | null }>(
      "SELECT reserved_credits,actual_credits,settled_at FROM rule_usage WHERE job_id=$1", [result.jobId],
    )).rows[0];
    expect(usage).toMatchObject({ reserved_credits: 2, actual_credits: 0 });
    expect(usage.settled_at).not.toBeNull();
    expect((await db.query("SELECT health FROM rule_sources WHERE source_id=$1", [source.sourceId])).rows).toEqual([{ health: "unknown" }]);
    expect((await db.query("SELECT id FROM rule_source_observations WHERE source_id=$1", [source.sourceId])).rows).toHaveLength(0);
  });
});
