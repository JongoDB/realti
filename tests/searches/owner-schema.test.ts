import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { applySearchOwnerSchema, applySchemaCli, migration } from "../../scripts/apply-search-owner-schema";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

describe("docs/specs/search-management.md", () => {
  it("applies once on pre-change storage, preserves existing ownership and refuses partial or wrong definitions", async () => {
    const db = await createTestDatabase({ before: migration });
    try {
      await db.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('buyer','buyer@example.com',true,now(),now());
        insert into searches (owner_user_id,name) values ('buyer','Original');`);
      expect(await applySearchOwnerSchema(db)).toContain("installed");
      expect(await applySearchOwnerSchema(db)).toContain("already installed");
      expect((await db.query("select name from searches where owner_user_id='buyer'")).rows).toEqual([{ name: "Original" }]);
      await db.exec("insert into searches (owner_user_id,name) values ('buyer','Second')");
      await db.exec("drop index invitations_inviter_created_idx");
      await expect(applySearchOwnerSchema(db)).rejects.toThrow("stop for owner review");
      await db.exec("create index invitations_inviter_created_idx on invitations (created_at,invited_by_user_id)");
      await expect(applySearchOwnerSchema(db)).rejects.toThrow("stop for owner review");
    } finally { await db.close(); }
  });

  it("recognizes fresh migrated fixtures, and refuses an empty or partially upgraded database", async () => {
    const fresh = await createTestDatabase();
    const empty = await createTestDatabase({ before: "0000_" });
    const partial = await createTestDatabase({ before: migration });
    try {
      expect(await applySearchOwnerSchema(fresh)).toContain("already installed");
      await expect(applySearchOwnerSchema(empty)).rejects.toThrow("stop for owner review");
      await partial.exec("create index searches_owner_user_id_idx on searches (owner_user_id)");
      await expect(applySearchOwnerSchema(partial)).rejects.toThrow("stop for owner review");
      // Failed attempts leave the unique constraint and the partial index untouched.
      expect((await partial.query("select conname from pg_constraint where conname='searches_owner_user_id_unique'")).rows).toHaveLength(1);
    } finally { await fresh.close(); await empty.close(); await partial.close(); }
  });

  it("dry runs with no connection; apply needs an explicit URL and flag", async () => {
    const connect = vi.spyOn(Client.prototype, "connect").mockImplementation(() => { throw new Error("must not connect"); });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      await applySchemaCli([], { DATABASE_URL: "postgres://user:secret@localhost/local_fixture" });
      expect(connect).not.toHaveBeenCalled();
      expect(output.mock.calls.flat().join("\n")).not.toContain("secret");
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--force"], {})).rejects.toThrow("Usage");
    } finally { vi.restoreAllMocks(); }
  });
});
