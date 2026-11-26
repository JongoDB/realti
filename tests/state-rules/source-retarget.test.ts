import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { resetStorage } from "./storage-fixtures";
import { changeSource, oldSourceText, retainedQuote, sourceChangeFixture } from "./source-change-fixtures";

describe("docs/specs/state-rules.md: deterministic changed-evidence candidates", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { vi.useRealTimers(); await db?.close(); });

  it("retargets unchanged content to the next unused review version without publishing it", async () => {
    const f = await sourceChangeFixture(db), existing = { ...f.rule, version: 9 };
    await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,9,'candidate','existing-reviewed-version',$2,$3,$4)", [f.rule.ruleId, JSON.stringify(existing), JSON.stringify(f.pack), ruleContentHash(existing)]);
    const changed = await changeSource(db, f);
    expect(changed.result.status).toBe("success");
    const candidates = (await db.query<{ id: string; version: number; candidate: Rule; context: { origin: string; recheck: { parentVersion: number } } }>("SELECT * FROM rule_review_items WHERE cause='candidate' AND version<>9")).rows;
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ version: 10, context: { origin: "recheck", recheck: { parentVersion: 1 } } });
    expect(candidates[0].candidate).toEqual({ ...f.rule, version: 10, status: "AI-drafted", reviewer: null, lastVerifiedAt: null,
      citations: [{ ...f.rule.citations[0], snapshotHash: hashText(changed.text) }],
    });
    expect((await db.query("SELECT version FROM state_rule_versions")).rows).toEqual([{ version: 1 }]);
    expect((await db.query("SELECT id FROM rule_checks")).rows).toEqual([]);
    const snapshot = { events: (await db.query("SELECT * FROM rule_status_events")).rows, items: (await db.query("SELECT * FROM rule_review_items")).rows };
    const { invalidateSourceChange } = await import("../../lib/state-rules/source-invalidation");
    await db.query("BEGIN");
    await invalidateSourceChange(db, { sourceId: f.sourceId, oldHash: hashText(oldSourceText), newHash: hashText(changed.text), jobId: changed.result.jobId!, now: changed.now });
    await db.query("COMMIT");
    expect({ events: (await db.query("SELECT * FROM rule_status_events")).rows, items: (await db.query("SELECT * FROM rule_review_items")).rows }).toEqual(snapshot);
  });

  it.each([
    ["ambiguous quote", `${oldSourceText}\n\n${retainedQuote}`],
    ["lost locator", `A newly inserted first paragraph.\n\n${oldSourceText}`],
    ["changed quote", oldSourceText.replace("written notice", "a signed document")],
  ])("keeps manual review and invalidation when there is a %s", async (_reason, text) => {
    const f = await sourceChangeFixture(db);
    expect((await changeSource(db, f, text)).result.status).toBe("success");
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check" }]);
    expect((await db.query("SELECT context->>'redraftRequired' AS redraft FROM rule_review_items WHERE cause='source_changed'")).rows).toEqual([{ redraft: "true" }]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='candidate'")).rows).toEqual([]);
  });

  it("does not retarget a multi-source rule while another dependency is no longer current", async () => {
    const f = await sourceChangeFixture(db, true);
    await db.query("UPDATE rule_sources SET health='failed' WHERE source_id='other-public-source'");
    expect((await changeSource(db, f)).result.status).toBe("success");
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check" }]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='candidate'")).rows).toEqual([]);
  });

  it("does not treat another dependency's future interval deadline as satisfying its missed July check", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-07-02T12:00:00Z"));
    const f = await sourceChangeFixture(db, true);
    await db.query("UPDATE rule_sources SET last_success_at='2027-06-30T12:00:00Z',next_due_at='2027-07-30T23:59:59Z' WHERE source_id='other-public-source'");
    expect((await changeSource(db, f)).result.status).toBe("success");
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='candidate'")).rows).toEqual([]);
    expect((await db.query("SELECT context->>'redraftRequired' AS redraft FROM rule_review_items WHERE cause='source_changed'")).rows).toEqual([{ redraft: "true" }]);
  });

  it("rolls back snapshots, observations and status if review persistence fails", async () => {
    const f = await sourceChangeFixture(db), before = (await db.query("SELECT id FROM rule_source_observations")).rows;
    const connection = { async query<T>(statement: string, params?: unknown[]) {
      if (statement.includes("INSERT INTO rule_review_items")) throw new Error("synthetic review write failure");
      return db.query<T>(statement, params);
    } };
    expect((await changeSource(connection, f)).result.status).toBe("failure");
    expect((await db.query("SELECT hash FROM rule_source_snapshots")).rows).toEqual([{ hash: hashText(oldSourceText) }]);
    expect((await db.query("SELECT id FROM rule_source_observations WHERE status<>'failure'")).rows).toEqual(before);
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted" }]);
  });
});
