import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { historicalDatabase } from "../state-rules/storage-fixtures";
import { seed, legacyAccept } from "../deals/fixtures";
import { applyPlanOriginsSchema, applySchemaCli, migration } from "../../scripts/apply-plan-origins-schema";

let db: PGlite;
beforeAll(async () => { db = await historicalDatabase(migration); });
afterAll(async () => { await db?.close(); });

describe("docs/specs/plan.md — additive Plan origins schema", () => {
  it("lists missing CORE prerequisites before applying or probing an empty database", async () => {
    const empty = await createTestDatabase({ before: "0000_" });
    try {
      await expect(applyPlanOriginsSchema(empty)).rejects.toThrow("Missing Plan origins schema prerequisites: plans, steps");
      expect((await empty.query("select tablename from pg_tables where schemaname='public'")).rows).toEqual([]);
      await empty.exec("create table plans (id uuid primary key)");
      await expect(applyPlanOriginsSchema(empty)).rejects.toThrow("Missing Plan origins schema prerequisites: steps");

      expect((await empty.query("select nspname from pg_namespace where nspname like 'rlt45_reference_%'")).rows).toEqual([]);
    } finally { await empty.close(); }
  });

  it("upgrades pre-change storage idempotently without modifying existing CORE checks or legacy writes", async () => {
    const ids = await seed(db);
    const checks = (await db.query("select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.plans'::regclass order by conname")).rows;
    expect(await applyPlanOriginsSchema(db)).toMatch(/installed/);
    expect(await applyPlanOriginsSchema(db)).toMatch(/already installed/);
    expect((await db.query("select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.plans'::regclass order by conname")).rows).toEqual(checks);
    await db.query("update homes set address_line='Legacy edited address' where id=$1", [ids.home]);
    await db.query("update memberships set removed_at=now() where id=$1", [ids.member]);
    await legacyAccept(db, ids);
    const insert = (step: string, key: string) => db.query("insert into plan_step_origins (step_id,plan_id,context_key,origin_kind,semantic_key,phase,input_hash,generated_fields) values ($1,$2,'household','national',$3,'pre_offer',$4,'{}')", [step, ids.plan, key, "a".repeat(64)]);
    await insert(ids.open, "buyer_agreement");
    await expect(insert(ids.done, "buyer_agreement")).rejects.toThrow(/unique/);
    await db.query("update plan_step_origins set dismissed_at=now() where step_id=$1", [ids.open]);
    await insert(ids.done, "buyer_agreement");
    await db.query("update plan_step_origins set superseded_by_step_id=$1 where step_id=$2", [ids.done, ids.open]);
    await db.query("delete from steps where id=$1", [ids.done]);
    expect((await db.query("select superseded_by_step_id from plan_step_origins where step_id=$1", [ids.open])).rows).toEqual([{ superseded_by_step_id: null }]);
    await db.query("delete from searches where id=$1", [ids.search]);
    expect((await db.query("select count(*)::int as n from plan_step_origins")).rows).toEqual([{ n: 0 }]);
  });

  it("rejects unexpected shape instead of silently accepting drift", async () => {
    await db.exec("alter table plan_step_origins add column unexpected text");
    await expect(applyPlanOriginsSchema(db)).rejects.toThrow("Unexpected Plan origins schema definitions");
    await db.exec("alter table plan_step_origins drop column unexpected");
  });

  it("dry-runs without connecting even with a URL; applying requires an explicit flag and URL", async () => {
    const connect = vi.spyOn(Client.prototype, "connect").mockImplementation(() => { throw new Error("Must not connect"); });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      await applySchemaCli([], { DATABASE_URL: "postgresql://user:secret@localhost/local_only" });
      expect(connect).not.toHaveBeenCalled();
      expect(output.mock.calls.flat().join("\n")).not.toContain("secret");
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--force"], {})).rejects.toThrow("Usage");
    } finally { connect.mockRestore(); output.mockRestore(); }
  });
});
