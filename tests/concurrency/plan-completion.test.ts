// Only the guarded disposable PostgreSQL fixture is used. No DATABASE_URL is read.
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { ensurePlan } from "../../lib/plans/commands";
import { createStep, transitionStep } from "../../lib/steps/commands";
import { readStepCompletion } from "../../lib/plans/completion";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

let admin: PoolClient;
let pool: Pool;
let blocker: PoolClient;

describe("docs/specs/plan.md — completion Plan-lock races on local PostgreSQL", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = "rlt46-completion-race";
    admin = await pool.connect(); blocker = await pool.connect();
    expect((await admin.query("select pg_backend_pid() as pid")).rows[0].pid)
      .not.toBe((await blocker.query("select pg_backend_pid() as pid")).rows[0].pid);
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  }, 60000);
  afterAll(async () => {
    setTestDb(null);
    await blocker?.query("rollback").catch(() => {});
    try { blocker?.release(true); } catch {}
    try { admin?.release(true); } catch {}
    await pool?.end().catch(() => {});
  });
  beforeEach(async () => {
    await admin.query("truncate table public.searches cascade");
    await admin.query('delete from public."user"');
  });
  it("concurrent completion retries serialize with one actor, timestamp and event", async () => {
    const f = await commandFixture();
    const step = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Discuss", ownerRole: "lender", domain: "financing" });
    if (!step.ok) throw new Error(step.code);
    const read = await readStepCompletion(f.people.partner, f.search.id, step.stepId);
    if (!read.ok) throw new Error(read.code);
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const input = { mutationId: crypto.randomUUID(), expectedVersion: read.view.version, note: "Discussed the work" };
    const first = transitionStep(f.people.partner, f.search.id, step.stepId, "complete", input);
    const second = transitionStep(f.people.partner, f.search.id, step.stepId, "complete", input);
    try {
      const deadline = Date.now() + 5000;
      let waiting = 0;
      while (Date.now() < deadline && waiting < 2) {
        waiting = (await admin.query("select count(*)::int as n from pg_stat_activity where application_name='rlt46-completion-race' and wait_event_type='Lock'")).rows[0].n;
        if (waiting < 2) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(2);
    } finally { await blocker.query("commit"); }
    const results = await Promise.all([first, second]);
    expect(results[0]).toEqual(results[1]);
    expect(await transitionStep(f.people.buyer, f.search.id, step.stepId, "complete", input)).toEqual({ ok: false, code: "validation" });
    const events = (await admin.query("select * from plan_events where step_id=$1", [step.stepId])).rows;
    expect(events).toHaveLength(1);
    const completed = (await admin.query("select * from steps where id=$1", [step.stepId])).rows[0];
    expect(completed.completed_by_user_id).toBe(events[0].actor_user_id);
    expect(completed.completed_at).toEqual(events[0].created_at);
    expect(await transitionStep(f.people.buyer, f.search.id, step.stepId, "complete", { ...input, mutationId: crypto.randomUUID() })).toEqual({ ok: false, code: "stale_step" });
  });
  it("complete against reopen with different mutation ids cannot both change the same version", async () => {
    const f = await commandFixture();
    const step = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Discuss", ownerRole: "buyer", domain: "general" });
    if (!step.ok) throw new Error(step.code);
    const read = await readStepCompletion(f.people.partner, f.search.id, step.stepId);
    if (!read.ok) throw new Error(read.code);
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const completing = transitionStep(f.people.partner, f.search.id, step.stepId, "complete", { mutationId: crypto.randomUUID(), expectedVersion: read.view.version });
    const reopening = transitionStep(f.people.buyer, f.search.id, step.stepId, "reopen", { mutationId: crypto.randomUUID(), expectedVersion: read.view.version });
    try {
      const deadline = Date.now() + 5000;
      let waiting = 0;
      while (Date.now() < deadline && waiting < 2) {
        waiting = (await admin.query("select count(*)::int as n from pg_stat_activity where application_name='rlt46-completion-race' and wait_event_type='Lock'")).rows[0].n;
        if (waiting < 2) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(2);
    } finally { await blocker.query("commit"); }
    const [completed, reopened] = await Promise.all([completing, reopening]);
    expect(completed).toMatchObject({ ok: true });
    expect(reopened).toMatchObject({ ok: false });
    if (!reopened.ok) expect(["stale_step", "illegal_transition"]).toContain(reopened.code);
    expect((await admin.query("select status from steps where id=$1", [step.stepId])).rows[0].status).toBe("done");
    expect((await admin.query("select event from plan_events where step_id=$1", [step.stepId])).rows).toEqual([{ event: "step.completed" }]);
  });

});
