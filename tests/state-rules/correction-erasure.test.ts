import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";

describe("docs/specs/state-rules.md and data-rights.md: private correction cleanup", () => {
  let db: PGlite;
  let correctionId: string;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ('other-owner','other@example.invalid',true,now(),now())`);
    correctionId = (await db.query<{ id: string }>(`INSERT INTO rule_corrections
      (rule_id,version,submitter_id,submitter_attribution,submitter_role,category,field,suggested_value,source_id,locator,state,disposition_reason,resolved_by,resolved_attribution,resolved_at)
      VALUES ('TX.forms.review',1,$1,'recorded','agent','wording','private-field',
      '{"note":"private-value"}','trec-forms','{"section":"private-locator"}','resolved','private-reason','other-owner','recorded',now()) RETURNING id`, [actorId])).rows[0].id;
  });
  afterEach(async () => { await db?.close(); });
  async function row() { return (await db.query<Record<string, unknown>>("SELECT * FROM rule_corrections WHERE id=$1", [correctionId])).rows[0]; }
  function expectTombstone(value: Awaited<ReturnType<typeof row>>, before: Awaited<ReturnType<typeof row>>) {
    expect(value).toEqual({ ...before, submitter_id: null, submitter_attribution: "erased", submitter_role: null,
      field: null, suggested_value: null, source_id: null, locator: null, disposition_reason: null,
      resolved_by: null, resolved_attribution: "erased", revision: Number(before.revision) + 1 });
    expect(JSON.stringify(value)).not.toContain("private-");
  }
  it("joins an outer transaction without committing unrelated work and remains idempotent until caller rollback", async () => {
    const { eraseAccountCorrections } = await import("../../lib/data-rights/account-corrections");
    const before = await row();
    await db.query("BEGIN");
    try {
      await db.query(`UPDATE "user" SET name='outer transaction canary' WHERE id=$1`, [actorId]);
      expect(await eraseAccountCorrections(actorId, { db })).toEqual({ scrubbed: 1 });
      expectTombstone(await row(), before);
      expect(await eraseAccountCorrections(actorId, { db })).toEqual({ scrubbed: 0 });
    } finally { await db.query("ROLLBACK"); }
    expect(await row()).toEqual(before);
    expect((await db.query('SELECT name FROM "user" WHERE id=$1', [actorId])).rows).toEqual([{ name: null }]);
  });
  it("leaves failure recovery to the caller without rolling back its outer transaction", async () => {
    const { eraseAccountCorrections } = await import("../../lib/data-rights/account-corrections");
    const before = await row();
    const boundaries: string[] = [];
    const connection = { query: async <T>(sql: string, params?: unknown[]) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) boundaries.push(sql);
      if (sql.startsWith("WITH scrubbed")) throw new Error("fixture cleanup failure");
      return { rows: (await db.query(sql, params)).rows as T[] };
    } };
    await db.query("BEGIN");
    try {
      await db.query(`UPDATE "user" SET name='outer transaction canary' WHERE id=$1`, [actorId]);
      await expect(eraseAccountCorrections(actorId, { db: connection })).rejects.toThrow("fixture cleanup failure");
      expect(boundaries).toEqual([]);
      expect((await db.query('SELECT name FROM "user" WHERE id=$1', [actorId])).rows).toEqual([{ name: "outer transaction canary" }]);
      expect(await row()).toEqual(before);
    } finally { await db.query("ROLLBACK"); }
  });
  it("scrubs before auth deletion, preserving only the deidentified tombstone and invalidating stale forms once", async () => {
    const { eraseAccountCorrectionsStandalone } = await import("../../lib/data-rights/account-corrections");
    const before = await row();
    expect(await eraseAccountCorrectionsStandalone(actorId, { db })).toEqual({ scrubbed: 1 });
    expectTombstone(await row(), before);
    expect((await db.query('SELECT id FROM "user" WHERE id=$1', [actorId])).rows).toHaveLength(1);
    expect(await eraseAccountCorrectionsStandalone(actorId, { db })).toEqual({ scrubbed: 0 });
    const scrubbed = await row();
    await db.query('DELETE FROM "user" WHERE id=$1', [actorId]);
    expect(await row()).toEqual(scrubbed);
  });
  it("keeps the same fallback tombstone when auth deletion happens first", async () => {
    const before = await row();
    await db.query('DELETE FROM "user" WHERE id=$1', [actorId]);
    expectTombstone(await row(), before);
    const { eraseAccountCorrectionsStandalone } = await import("../../lib/data-rights/account-corrections");
    expect(await eraseAccountCorrectionsStandalone(actorId, { db })).toEqual({ scrubbed: 0 });
  });
  it("removes only the erased resolver's private disposition while retaining another submitter's correction", async () => {
    const { eraseAccountCorrectionsStandalone } = await import("../../lib/data-rights/account-corrections");
    const before = await row();
    expect(await eraseAccountCorrectionsStandalone("other-owner", { db })).toEqual({ scrubbed: 1 });
    expect(await row()).toEqual({ ...before, resolved_by: null, resolved_attribution: "erased", disposition_reason: null, revision: 2 });
    expect(await eraseAccountCorrectionsStandalone("other-owner", { db })).toEqual({ scrubbed: 0 });
  });
  it("rolls back a cleanup failure without partially scrubbing a correction", async () => {
    const { eraseAccountCorrectionsStandalone } = await import("../../lib/data-rights/account-corrections");
    const before = await row();
    const connection = { query: async <T>(sql: string, params?: unknown[]) => {
      if (sql === "COMMIT") throw new Error("fixture commit failure");
      return { rows: (await db.query(sql, params)).rows as T[] };
    } };
    await expect(eraseAccountCorrectionsStandalone(actorId, { db: connection })).rejects.toThrow("fixture commit failure");
    expect(await row()).toEqual(before);
  });
  it("a later disposition cannot put resolver identity or free text back into an erased tombstone", async () => {
    const { eraseAccountCorrectionsStandalone } = await import("../../lib/data-rights/account-corrections");
    await db.query("UPDATE rule_corrections SET state='pending' WHERE id=$1", [correctionId]);
    await eraseAccountCorrectionsStandalone(actorId, { db });
    const { resolveRuleReviewItem } = await import("../../lib/state-rules/review-queue");
    expect(await resolveRuleReviewItem(db, { userId: "other-owner", email: "other@example.invalid" },
      { itemId: correctionId, expectedRevision: 2, disposition: "dismissed", reason: "private-new-resolution" },
      { RULES_ADMIN_EMAIL: "other@example.invalid" })).toMatchObject({ ok: true, revision: 3 });
    expect(await row()).toMatchObject({ state: "dismissed", revision: 3, resolved_by: null,
      resolved_attribution: "erased", disposition_reason: null, submitter_role: null, field: null });
  });
});
