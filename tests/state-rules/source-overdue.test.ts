import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import * as invalidation from "../../lib/state-rules/source-invalidation";
import { ingestSource } from "../../lib/state-rules/sources";
import { resetStorage } from "./storage-fixtures";
import { oldSourceText, sourceChangeFixture } from "./source-change-fixtures";

describe("docs/specs/state-rules.md: overdue evidence fencing", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { await db?.close(); });

  it("records one system fence per deadline without creating or committing its own transaction", async () => {
    const f = await sourceChangeFixture(db), now = new Date(), deadline = new Date(now.getTime() - 1000);
    expect(invalidation.recordSourceOverdue).toBeTypeOf("function");
    await db.query("BEGIN");
    await invalidation.recordSourceOverdue(db, f.sourceId, deadline, now);
    await invalidation.recordSourceOverdue(db, f.sourceId, deadline, now);
    expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check", revision: 2 }]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='source_overdue'")).rows).toHaveLength(1);
    await db.query("ROLLBACK");
    expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted", revision: 1 }]);
    expect((await db.query("SELECT id FROM rule_review_items")).rows).toEqual([]);
  });

  it("fences overdue imported guidance before admin provider work and does not restore it after unchanged recovery", async () => {
    const f = await sourceChangeFixture(db), now = new Date();
    await db.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2 WHERE source_id=$3", [new Date(now.getTime() - 40 * 86400000), new Date(now.getTime() - 86400000), f.sourceId]);
    let statusAtProvider: unknown;
    const result = await ingestSource(db, f.sourceId, { env: {}, now, idempotencyKey: crypto.randomUUID(),
      preflight: async () => ({ finalUrl: f.source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch() {
        statusAtProvider = (await db.query("SELECT status FROM rule_status_projection")).rows;
        return { ok: true, evidence: { text: oldSourceText, finalUrl: f.source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } };
      } },
    });
    expect(result.status).toBe("success");
    expect(statusAtProvider).toEqual([{ status: "needs-re-check" }]);
    expect((await db.query("SELECT status,last_verified_at FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check", last_verified_at: null }]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='source_changed'")).rows).toEqual([]);
  });
});
