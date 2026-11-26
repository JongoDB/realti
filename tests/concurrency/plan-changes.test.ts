// Only the existing guarded disposable PostgreSQL target is used. No service is started.
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { addressKey } from "../../lib/jurisdictions/model";
import { hash } from "../../lib/plans/proposals";
import { readPlanChanges, reviewPlanChange } from "../../lib/plans/review";
import { confirmStepDate, readStepDateProposal } from "../../lib/plans/dates";
import { saveIntake } from "../../lib/plans/intake";
import { transitionStep } from "../../lib/steps/commands";
import { changesFixture, mutation } from "../plans/changes-fixtures";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

const { connectionScope } = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { connectionScope: new AsyncLocalStorage<AppDatabase>() };
});
vi.mock("../../lib/db/client", async importOriginal => {
  const original = await importOriginal<typeof import("../../lib/db/client")>();
  return { ...original, getDb: () => {
    const db = connectionScope.getStore();
    if (!db) throw new Error("plan_changes_test_connection_required");
    return db;
  } };
});

type Fixture = Awaited<ReturnType<typeof changesFixture>>;
type Change = { stepId: string; expectedReviewHash: string; choices: string[] };
let pool: Pool;
let observer: PoolClient;
let fixtureConnection: PoolClient;
let firstConnection: PoolClient;
let secondConnection: PoolClient;
let firstPid: number, secondPid: number;
const on = <T>(client: PoolClient, command: () => Promise<T>) => connectionScope.run(drizzle(client, { schema }), command);
const seed = <T>(command: () => Promise<T>) => on(fixtureConnection, command);

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function sqlText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "text" in value && typeof value.text === "string") return value.text;
  return "";
}

// Pause only after PostgreSQL has granted the command's actual Plan row lock.
// All command reads/writes still run on its own backend and real transaction.
function pauseAfterPlanLock(client: PoolClient) {
  const acquired = latch(), release = latch();
  const original = client.query;
  let armed = true;
  const query = vi.spyOn(client, "query").mockImplementation((async (...args: unknown[]) => {
    const result = await Reflect.apply(original, client, args);
    if (armed && /from\s+"plans"[\s\S]*for update/i.test(sqlText(args[0]))) {
      armed = false;
      acquired.resolve();
      await release.promise;
    }
    return result;
  }) as PoolClient["query"]);
  return { acquired: acquired.promise, release: release.resolve, restore: () => query.mockRestore() };
}

async function observedPlanWait(cancelled: () => boolean) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !cancelled()) {
    const result = await observer.query("select wait_event_type,query,pg_blocking_pids(pid) as blockers from pg_stat_activity where pid=$1", [secondPid]);
    const activity = result.rows[0];
    if (activity?.wait_event_type === "Lock" && /from\s+"plans"[\s\S]*for update/i.test(activity.query)) {
      expect(activity.blockers).toContain(firstPid);
      return;
    }
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  throw new Error("plan_row_lock_wait_not_observed");
}

async function orderedRace<A, B>(firstCommand: () => Promise<A>, secondCommand: () => Promise<B>): Promise<[A, B]> {
  const gate = pauseAfterPlanLock(firstConnection);
  const first = on(firstConnection, firstCommand);
  let second: Promise<B> | undefined;
  let observation: Promise<void> | undefined;
  let cancelled = false;
  try {
    await Promise.race([gate.acquired, first.then(() => { throw new Error("first_command_finished_before_plan_lock"); })]);
    second = on(secondConnection, secondCommand);
    observation = observedPlanWait(() => cancelled);
    await Promise.race([observation, second.then(() => { throw new Error("second_command_did_not_wait_for_plan_lock"); })]);
  } finally {
    cancelled = true;
    gate.release();
    await Promise.allSettled([first, ...(second ? [second] : []), ...(observation ? [observation] : [])]);
    gate.restore();
  }
  return [await first, await second!];
}

async function changeFor(f: Fixture) {
  const view = await seed(() => readPlanChanges(f.people.buyer, f.search.id));
  expect(view.ok).toBe(true);
  if (!view.ok) throw new Error("review_read_failed");
  const changes: Change[] = view.changes;
  const change = changes.find(row => row.stepId === f.step.id);
  expect(change).toBeDefined();
  return change!;
}
async function anchor(f: Fixture, on: string) {
  return saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on, at: null, zone: null } } });
}
async function datedFixture() {
  const f = await seed(changesFixture);
  // Imported releases are append-only even in the disposable database. Keep
  // prior fixture evidence and choose a new release instead of truncating it.
  const release = (await observer.query("select coalesce(max(release),0)+1 as release from state_pack_releases where state='PA'")).rows[0].release;
  const pack = { ...f.pack(), release };
  f.setPack(pack);
  await observer.query("insert into state_pack_releases (state,release,schema_version,fixture_only,pack,content_hash) values ($1,$2,1,false,$3,$4)", [pack.state, pack.release, JSON.stringify(pack), hash(pack)]);
  expect(await seed(() => anchor(f, "2026-11-02"))).toMatchObject({ ok: true });
  const proposal = await seed(() => readStepDateProposal(f.people.buyer, f.search.id, f.step.id));
  expect(proposal).toMatchObject({ ok: true, eligible: true, proposal: { on: "2026-11-07" } });
  if (!proposal.ok || !proposal.expectedProposalHash) throw new Error("date_preparation_failed");
  return { f, input: { ...mutation(), expectedVersion: proposal.expectedVersion, expectedProposalHash: proposal.expectedProposalHash } };
}
const stepRow = async (f: Fixture) => (await observer.query("select row_to_json(s) as step from steps s where id=$1", [f.step.id])).rows[0].step;

describe("docs/specs/plan.md — replacement, archive and date Plan-lock races", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    observer = await pool.connect(); fixtureConnection = await pool.connect();
    firstConnection = await pool.connect(); secondConnection = await pool.connect();
    await migrate(drizzle(observer, { schema }), { migrationsFolder: "./drizzle" });
    firstPid = (await firstConnection.query("select pg_backend_pid() as pid")).rows[0].pid;
    secondPid = (await secondConnection.query("select pg_backend_pid() as pid")).rows[0].pid;
    expect(firstPid).not.toBe(secondPid);
  });
  beforeEach(async () => {
    await observer.query("truncate data_rights_cleanup_objects, data_deletion_requests, data_rights_runtime, searches cascade");
    await observer.query('delete from "user"');
  });
  afterEach(async () => {
    await firstConnection?.query("rollback"); await secondConnection?.query("rollback");
    vi.restoreAllMocks(); vi.unstubAllEnvs();
  });
  afterAll(async () => {
    for (const client of [firstConnection, secondConnection, fixtureConnection, observer]) client?.release();
    await pool?.end();
  });

  it("seeds the shared command fixture without overlapping queries on one PostgreSQL client", async () => {
    let active = 0, peak = 0;
    const original = fixtureConnection.query;
    const query = vi.spyOn(fixtureConnection, "query").mockImplementation((async (...args: unknown[]) => {
      active++;
      peak = Math.max(peak, active);
      try { return await Reflect.apply(original, fixtureConnection, args); }
      finally { active--; }
    }) as PoolClient["query"]);
    try {
      const f = await seed(commandFixture);
      expect(peak).toBe(1);
      expect(Object.keys(f.people)).toHaveLength(10);
      expect((await observer.query('select count(*)::int as n from "user"')).rows).toEqual([{ n: 10 }]);
    } finally { query.mockRestore(); }
  });

  it("two same-UUID replacement commands wait and commit one successor and review event", async () => {
    const f = await seed(changesFixture), old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
    const change = await changeFor(f);
    expect(change.choices).toContain("replace");
    const input = { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" as const };
    const results = await orderedRace(
      () => reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input),
      () => reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input),
    );
    expect(results).toMatchObject([{ ok: true }, { ok: true }]);
    expect(results[0]).toEqual(results[1]);
    const origins = (await observer.query("select step_id,superseded_at,superseded_by_step_id from plan_step_origins where plan_id=$1 and semantic_key='PA.plan.review'", [f.plan.id])).rows;
    expect(origins).toHaveLength(2);
    const predecessor = origins.find(row => row.step_id === f.step.id)!;
    const successor = origins.find(row => row.step_id !== f.step.id)!;
    expect(predecessor.superseded_at).not.toBeNull();
    expect(predecessor.superseded_by_step_id).toBe(successor.step_id);
    expect(successor.superseded_at).toBeNull();
    expect((await observer.query("select status,due_on,completed_at from steps where id=$1", [successor.step_id])).rows).toEqual([{ status: "todo", due_on: null, completed_at: null }]);
    const events = (await observer.query("select event,mutation_id from plan_events where plan_id=$1 and event='plan.change_reviewed'", [f.plan.id])).rows;
    expect(events).toEqual([{ event: "plan.change_reviewed", mutation_id: input.mutationId }]);
  });

  it("archive commits first and the waiting completion is denied without changing the Step", async () => {
    const f = await seed(changesFixture);
    const original = f.pack();
    f.setPack({ ...original, release: 2, rules: [...original.rules, { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] } }] });
    const change = await changeFor(f), before = await stepRow(f);
    expect(change.choices).toEqual(["keep", "earlier"]);
    const [archived, completed] = await orderedRace(
      () => reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "earlier" }),
      () => transitionStep(f.people.partner, f.search.id, f.step.id, "complete", { ...mutation(), note: "Reviewed the work" }),
    );
    expect(archived).toMatchObject({ ok: true });
    expect(completed).toEqual({ ok: false, code: "step_read_only" });
    expect(await stepRow(f)).toEqual(before);
    expect((await observer.query("select earlier_at from plan_step_origins where step_id=$1", [f.step.id])).rows[0].earlier_at).not.toBeNull();
    expect((await observer.query("select id from plan_events where step_id=$1 and event='step.completed'", [f.step.id])).rows).toEqual([]);
  });

  it("facts commit first and the waiting Confirm date rejects its stale proposal without publishing operative fields", async () => {
    const { f, input } = await datedFixture(), before = await stepRow(f);
    const [saved, confirmed] = await orderedRace(
      () => anchor(f, "2026-11-03"),
      () => confirmStepDate(f.people.partner, f.search.id, f.step.id, input),
    );
    expect(saved).toMatchObject({ ok: true });
    expect(confirmed).toMatchObject({ ok: false, code: "stale_proposal", proposal: { on: "2026-11-08" } });
    expect(await stepRow(f)).toEqual(before);
    expect((await observer.query("select id from plan_events where step_id=$1 and event='step.date_confirmed'", [f.step.id])).rows).toEqual([]);
  });

  it("Confirm date commits first and waiting fact synchronization preserves that date while opening review", async () => {
    const { f, input } = await datedFixture();
    const [confirmed, saved] = await orderedRace(
      () => confirmStepDate(f.people.partner, f.search.id, f.step.id, input),
      () => anchor(f, "2026-11-03"),
    );
    expect(confirmed).toMatchObject({ ok: true, on: "2026-11-07" });
    expect(saved).toMatchObject({ ok: true });
    const step = await stepRow(f);
    expect(step).toMatchObject({ due_on: "2026-11-07", counts_from_on: "2026-11-02", counts_from_key: "contract_effective", period_days: 5, day_basis: "calendar" });
    expect(step.counting_convention.inputs["events.contractEffective"].value.on).toBe("2026-11-02");
    expect((await observer.query("select id from plan_events where step_id=$1 and event='step.date_confirmed'", [f.step.id])).rows).toHaveLength(1);
    const view = await seed(() => readPlanChanges(f.people.buyer, f.search.id));
    expect(view.ok).toBe(true);
    if (!view.ok) throw new Error("review_read_failed");
    const changes: Change[] = view.changes;
    expect(changes.find(row => row.stepId === f.step.id)).toMatchObject({ stepId: f.step.id, expectedReviewHash: expect.stringMatching(/^[a-f0-9]{64}$/), choices: ["confirm_date", "keep_date"] });
  });
});
