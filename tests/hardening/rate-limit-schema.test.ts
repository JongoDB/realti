import { existsSync } from "node:fs";
import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { runSchemaDryRuns } from "../../scripts/release/dry-run-schema";

async function ownerScript() {
  expect(existsSync("scripts/apply-rate-limits-schema.ts"), "reviewed RLT-30 additive apply script exists").toBe(true);
  return import("../../scripts/apply-rate-limits-schema");
}

describe("docs/specs/ci-hardening.md — RLT-30 additive rate-limit schema", () => {
  it("applies only the new tables, preserves existing rows, and recognizes a second apply and migrated fixtures", async () => {
    const { migration, applyRateLimitsSchema, rateLimitsSchemaShape } = await ownerScript();
    const before = await createTestDatabase({ before: migration });
    const fresh = await createTestDatabase();
    try {
      await before.exec(`insert into "user" (id,email,email_verified,created_at,updated_at)
        values ('schema-buyer','schema-buyer@example.com',true,now(),now())`);
      expect(await applyRateLimitsSchema(before)).toContain("schema installed");
      await before.exec(`insert into auth_rate_limits values ('opaque-digest',1,now(),now()+interval '1 hour');
        insert into request_limit_events (id,scope,subject_key) values (gen_random_uuid(),'listing_read','opaque-member')`);
      expect(await applyRateLimitsSchema(before)).toContain("already installed");
      expect(await applyRateLimitsSchema(fresh)).toContain("already installed");
      expect(await rateLimitsSchemaShape(before)).toEqual(await rateLimitsSchemaShape(fresh));
      expect((await before.query('select id from "user" where id=\'schema-buyer\'')).rows).toHaveLength(1);
      expect((await before.query("select count from auth_rate_limits")).rows).toEqual([{ count: 1 }]);
      expect((await before.query("select scope from request_limit_events")).rows).toEqual([{ scope: "listing_read" }]);
    } finally { await before.close(); await fresh.close(); }
  });

  it("rejects missing prerequisites and partially installed tables without changing their state", async () => {
    const { migration, applyRateLimitsSchema } = await ownerScript();
    const empty = await createTestDatabase({ before: "0000_" });
    const partial = await createTestDatabase({ before: migration });
    try {
      await expect(applyRateLimitsSchema(empty)).rejects.toThrow("prerequisites");
      await partial.exec("create table auth_rate_limits (key_hash text primary key)");
      await expect(applyRateLimitsSchema(partial)).rejects.toThrow("stop for owner review");
      expect((await partial.query("select to_regclass('public.request_limit_events') as name")).rows).toEqual([{ name: null }]);
    } finally { await empty.close(); await partial.close(); }
  });

  it.each([
    "alter table auth_rate_limits alter column count drop not null",
    "alter table request_limit_events alter column created_at drop default",
    "alter table request_limit_events add column unexpected text",
    "alter table request_limit_events add constraint unexpected check (scope <> '')",
    "alter table request_limit_events enable row level security",
    "drop index request_limit_events_retention_idx",
    "drop index request_limit_events_scope_subject_created_idx; create index request_limit_events_scope_subject_created_idx on request_limit_events (subject_key,scope,created_at)",
  ])("refuses drift in the whole installed shape: %s", async (drift) => {
    const { applyRateLimitsSchema } = await ownerScript();
    const db = await createTestDatabase();
    try {
      await db.exec(drift);
      await expect(applyRateLimitsSchema(db)).rejects.toThrow("stop for owner review");
    } finally { await db.close(); }
  });

  it("rejects malformed prerequisite definitions before installing any new objects", async () => {
    const { migration, applyRateLimitsSchema } = await ownerScript();
    const db = await createTestDatabase({ before: migration });
    try {
      await db.exec("alter table data_deletion_requests drop constraint data_deletion_requests_target_chk");
      await expect(applyRateLimitsSchema(db)).rejects.toThrow("prerequisites");
      expect((await db.query("select to_regclass('public.auth_rate_limits') as auth, to_regclass('public.request_limit_events') as events")).rows)
        .toEqual([{ auth: null, events: null }]);
    } finally { await db.close(); }
  });

  it("rejects zero-column objects masquerading as absent tables", async () => {
    const { migration, applyRateLimitsSchema } = await ownerScript();
    const db = await createTestDatabase({ before: migration });
    try {
      await db.exec("create table auth_rate_limits ()");
      await expect(applyRateLimitsSchema(db)).rejects.toThrow("stop for owner review");
      expect((await db.query("select to_regclass('public.request_limit_events') as name")).rows).toEqual([{ name: null }]);
    } finally { await db.close(); }
  });

  it("rolls back all new DDL when a later statement fails", async () => {
    const { migration, applyRateLimitsSchema } = await ownerScript();
    const db = await createTestDatabase({ before: migration });
    try {
      // An unrelated object owns a future index name. The preceding CREATE TABLEs must roll back.
      await db.exec("create table auth_rate_limits_expires_at_idx (canary text)");
      await expect(applyRateLimitsSchema(db)).rejects.toThrow();
      expect((await db.query("select to_regclass('public.auth_rate_limits') as auth, to_regclass('public.request_limit_events') as events")).rows)
        .toEqual([{ auth: null, events: null }]);
      expect((await db.query("select canary from auth_rate_limits_expires_at_idx")).rows).toEqual([]);
    } finally { await db.close(); }
  });

  it("dry runs offline and requires an explicit URL and --apply before connecting", async () => {
    const { applySchemaCli } = await ownerScript();
    const connect = vi.spyOn(Client.prototype, "connect").mockImplementation(() => { throw new Error("must not connect"); });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      await applySchemaCli([], { DATABASE_URL: "postgres://private:password-canary@invalid.example/private" });
      expect(connect).not.toHaveBeenCalled();
      expect(output.mock.calls.flat().join("\n")).toContain("DRY RUN");
      expect(output.mock.calls.flat().join("\n")).not.toContain("password-canary");
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--apply"], { DATABASE_URL: "  " })).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--force"], {})).rejects.toThrow("Usage");
      await expect(applySchemaCli(["--apply", "--apply"], {})).rejects.toThrow("Usage");
    } finally { vi.restoreAllMocks(); }
  });

  it("registers the owner preview before the later rule-review schema", () => {
    const scripts: string[] = [];
    expect(runSchemaDryRuns({ env: { DATABASE_URL: "postgres://fixture:fixture@127.0.0.1/local_fixture" },
      run: (_executable, args) => { scripts.push(args.at(-1)!); expect(args).not.toContain("--apply"); return 0; }, log: () => {},
    })).toBe(0);
    expect(scripts.indexOf("scripts/apply-rate-limits-schema.ts")).toBeGreaterThan(-1);
    expect(scripts.indexOf("scripts/apply-rule-review-schema.ts")).toBe(scripts.indexOf("scripts/apply-rate-limits-schema.ts")+1);
  });
});
