import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { historicalDatabase } from "../state-rules/storage-fixtures";
import { seed, legacyAccept } from "../deals/fixtures";
import { applyPlanEventsSchema, applySchemaCli, migration } from "../../scripts/apply-plan-events-schema";

let db: PGlite;
beforeAll(async () => { db = await historicalDatabase(migration); }, 60000);
afterAll(async () => { await db?.close(); });

describe("docs/specs/plan.md — additive Plan events schema", () => {
  it("upgrades a pre-change PGlite database idempotently and preserves CORE JSON CHECKs and legacy writes", async () => {
    const ids = await seed(db);
    const checks = (await db.query("select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.plans'::regclass order by conname")).rows;
    expect(await applyPlanEventsSchema(db)).toMatch(/installed/);
    expect(await applyPlanEventsSchema(db)).toMatch(/already installed/);
    expect((await db.query("select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.plans'::regclass order by conname")).rows).toEqual(checks);
    const intake = { schemaVersion: 1, revision: 1, contextHomeId: null, targetMoveOn: null, household: { "household.firstTimeBuyer": { value: false, provenance: "household_confirmed", asOf: "2026-01-01T00:00:00.000Z", recordedByUserId: ids.buyer } }, homes: {} };
    await db.query("update plans set facts=$1::jsonb where id=$2", [JSON.stringify({ first_time_buyer: false, intake }), ids.plan]);
    // Legacy readers/writers still know nothing about intake or plan_events.
    await db.query("insert into votes (home_id,user_id,vote,voter_role) values ($1,$2,'yes','realtor')", [ids.home, ids.agent]);
    await db.query("insert into comments (home_id,author_user_id,author_role,body) values ($1,$2,'realtor','legacy')", [ids.home, ids.agent]);
    await db.query("update homes set address_line='Legacy edited address' where id=$1", [ids.home]);
    await db.query("update memberships set removed_at=now() where id=$1", [ids.member]);
    await legacyAccept(db, ids);
    const event = crypto.randomUUID();
    await db.query("insert into plan_events (id,plan_id,step_id,actor_user_id,actor_role,event,payload,mutation_id) values ($1,$2,$3,$4,'buyer','step.edited',$5::jsonb,$6)", [event, ids.plan, ids.open, ids.buyer, JSON.stringify({ contextKey: "household", semanticKey: `manual:${ids.open}` }), crypto.randomUUID()]);
    await db.query("delete from steps where id=$1", [ids.open]);
    expect((await db.query("select step_id,payload->>'semanticKey' as key from plan_events where id=$1", [event])).rows).toEqual([{ step_id: null, key: `manual:${ids.open}` }]);
    await db.query("delete from homes where id=$1", [ids.home]);
    await db.query("delete from offer_intents where id=$1", [ids.offer]);
    expect((await db.query("select facts->'intake' as intake from plans where id=$1", [ids.plan])).rows).toEqual([{ intake }]);
    await db.query("delete from searches where id=$1", [ids.search]);
    expect((await db.query("select count(*)::int as n from plan_events")).rows).toEqual([{ n: 0 }]);
  });

  it("rejects unexpected shape instead of silently accepting drift", async () => {
    await db.exec("alter table plan_events add column unexpected text");
    await expect(applyPlanEventsSchema(db)).rejects.toThrow("Unexpected Plan events schema definitions");
    await db.exec("alter table plan_events drop column unexpected");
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
