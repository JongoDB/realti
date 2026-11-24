import { existsSync } from "node:fs";
import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

describe("docs/specs/data-rights.md", () => {
  it("adds only 0021 after 0020 and refuses partial/mismatched installed shapes", async () => {
    expect(existsSync("scripts/apply-data-rights-schema.ts"), "reviewed additive apply script exists").toBe(true);
    const { migration, applyDataRightsSchema } = await import("../../scripts/apply-data-rights-schema");
    const before = await createTestDatabase({ before: migration });
    const fresh = await createTestDatabase();
    try {
      expect(await applyDataRightsSchema(before)).toContain("installed");
      expect(await applyDataRightsSchema(before)).toContain("already installed");
      expect(await applyDataRightsSchema(fresh)).toContain("already installed");
      await before.exec("alter table data_deletion_requests drop constraint data_deletion_requests_target_chk");
      await expect(applyDataRightsSchema(before)).rejects.toThrow("stop for owner review");
      await fresh.exec("drop table data_rights_cleanup_objects");
      await expect(applyDataRightsSchema(fresh)).rejects.toThrow("stop for owner review");
    } finally { await before.close(); await fresh.close(); }
  });

  it("dry runs without connecting and applies only with explicit DATABASE_URL and --apply", async () => {
    expect(existsSync("scripts/apply-data-rights-schema.ts")).toBe(true);
    const { applySchemaCli } = await import("../../scripts/apply-data-rights-schema");
    const connect = vi.spyOn(Client.prototype, "connect").mockImplementation(() => { throw new Error("must not connect"); });
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      await applySchemaCli([], { DATABASE_URL: "postgres://user:password-canary@localhost/test" });
      expect(connect).not.toHaveBeenCalled();
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--force"], {})).rejects.toThrow("Usage");
    } finally { vi.restoreAllMocks(); }
  });
  it("requires an owner-selected runtime and increases configuration generation without electing a worker on schema apply", async () => {
    const { configureDataRightsRuntime, configureRuntimeCli } = await import("../../scripts/configure-data-rights-runtime");
    const db = await createTestDatabase();
    const selection = { origin: "https://realti.example", projectId: "fixture", generation: 1, verifiedPlan: "Free", restoreWindowHours: 6, checkedAt: new Date() };
    try {
      expect((await db.query("select id from data_rights_runtime")).rows).toHaveLength(0);
      await configureDataRightsRuntime(db,selection);
      await db.query("update data_rights_runtime set replay_ledger_hash=$1,replay_cursor=gen_random_uuid(),replay_generation=1",["a".repeat(64)]);
      await expect(configureDataRightsRuntime(db,selection)).rejects.toThrow("generation must increase");
      await configureDataRightsRuntime(db,{ ...selection,generation: 2 });
      expect((await db.query("select generation,replay_ledger_hash,replay_cursor,replay_generation from data_rights_runtime")).rows).toEqual([{ generation: 2,replay_ledger_hash: null,replay_cursor: null,replay_generation: null }]);
      await expect(configureDataRightsRuntime(db,{ ...selection,origin: "http://localhost" })).rejects.toThrow("Invalid worker selection");
      const connect = vi.spyOn(Client.prototype,"connect").mockImplementation(() => { throw new Error("must not connect"); });
      vi.spyOn(console,"log").mockImplementation(() => {});
      try { await configureRuntimeCli([],{}); expect(connect).not.toHaveBeenCalled(); }
      finally { vi.restoreAllMocks(); }
    } finally { await db.close(); }
  });

});
