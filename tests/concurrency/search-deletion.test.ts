import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, getDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { getSearchDeletionStatus, scheduleSearchDeletion, undoSearchDeletion } from "../../lib/data-rights/deletion";
import { lockSearchFence } from "../../lib/data-rights/guards";
import { createSearch } from "../../lib/searches/create-search";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";
import { createStep } from "../../lib/steps/commands";
import { renameSearch } from "../../lib/members";

let pool: Pool;
let observer: PoolClient;
let blocker: PoolClient;
const applicationName = "rlt140-deletion-race";
let sessionCreatedAt: Date;
const actor = (userId: string) => ({ userId, sessionCreatedAt });
const authority = { origin: "https://realti.example", projectId: "rlt140-race" };

type Scheduled = Extract<Awaited<ReturnType<typeof scheduleSearchDeletion>>, { ok: true }>;
function expectScheduled(result: unknown): asserts result is Scheduled {
  expect(result).toEqual({
    ok: true, requestId: expect.any(String), requestedAt: expect.any(Date), purgeAfter: expect.any(Date),
  });
}

async function waitingFor(query: string) {
  await vi.waitFor(async () => {
    const result = await observer.query(`select pid from pg_stat_activity
      where application_name=$1 and wait_event_type='Lock' and query ~* $2`, [applicationName, query]);
    expect(result.rows.length).toBeGreaterThan(0);
  }, { timeout: 5000, interval: 10 });
}

describe("docs/specs/data-rights.md — search deletion races on disposable PostgreSQL", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = applicationName;
    observer = await pool.connect();
    blocker = await pool.connect();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  }, 60000);
  beforeEach(async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    await observer.query("truncate data_rights_cleanup_objects, data_deletion_requests, data_rights_runtime, searches cascade");
    await observer.query('delete from "user"');
    // The host can lead the container clock by a fraction of a millisecond.
    // This fixture means a fresh session, never a future one: use the DB clock
    // that the command's unchanged freshness check uses.
    const { rows } = await observer.query("select clock_timestamp() as now");
    sessionCreatedAt = rows[0].now;
  });
  afterAll(async () => {
    setTestDb(null); vi.unstubAllEnvs();
    await blocker?.query("rollback").catch(() => {});
    blocker?.release(); observer?.release();
    await pool?.end();
  });

  it("an admitted operation commits before scheduling obtains the search fence", async () => {
    const f = await commandFixture();
    let admitted!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { admitted = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    const admission = getDb().transaction(async tx => {
      expect(await lockSearchFence(tx, f.people.partner, f.search.id)).toBe(true);
      admitted();
      await finish;
      await tx.update(schema.homes).set({ addressLine: "Admitted before suspension" }).where(eq(schema.homes.id, f.home.id));
    });
    await ready;
    const scheduling = scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    try { await waitingFor('searches.*for update'); }
    finally { release(); await Promise.allSettled([admission, scheduling]); }
    expectScheduled(await scheduling);
    expect((await observer.query("select address_line from homes where id=$1", [f.home.id])).rows[0].address_line).toBe("Admitted before suspension");
    expect((await observer.query("select deletion_request_id from searches where id=$1", [f.search.id])).rows[0].deletion_request_id).not.toBeNull();
  });

  it("returns valid Date values from PostgreSQL for the scheduling and recovery UI", async () => {
    const f = await commandFixture();
    const result = await scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    expectScheduled(result);
    expect(result.requestedAt).toBeInstanceOf(Date);
    expect(result.purgeAfter).toBeInstanceOf(Date);
    const status = await getSearchDeletionStatus(f.people.buyer, f.search.id);
    expect(status?.requestedAt).toBeInstanceOf(Date);
    expect(status?.purgeAfter).toBeInstanceOf(Date);
    expect(Number.isFinite(status?.requestedAt.getTime())).toBe(true);
  });

  it("scheduling wins admission: a waiting operation observes the fence and publishes nothing", async () => {
    const f = await commandFixture();
    await blocker.query("begin");
    await blocker.query("select id from memberships where search_id=$1 and user_id=$2 for update", [f.search.id, f.people.buyer]);
    const scheduling = scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    const admissions: Promise<boolean>[] = [];
    try {
      await waitingFor('memberships.*for update');
      admissions.push(getDb().transaction(async tx => {
        const allowed = await lockSearchFence(tx, f.people.partner, f.search.id);
        if (allowed) await tx.update(schema.homes).set({ addressLine: "Must not publish" }).where(eq(schema.homes.id, f.home.id));
        return allowed;
      }));
      await waitingFor('searches.*for share');
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([scheduling, ...admissions]);
    }
    expectScheduled(await scheduling);
    expect(await admissions[0]).toBe(false);
    expect((await observer.query("select address_line from homes where id=$1", [f.home.id])).rows[0].address_line).toBe("1 Main St");
  });

  it("scheduling against createSearch at the cap counts the fenced root and leaves undo unconditional", async () => {
    const f = await commandFixture();
    for (let n = 1; n < 5; n++) expect(await createSearch(f.people.buyer, `Search ${n}`))
      .toEqual({ ok: true, searchId: expect.any(String) });
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || $1,0))", [f.people.buyer]);
    const creation = createSearch(f.people.buyer, "Sixth search");
    try {
      await waitingFor('pg_advisory_xact_lock');
      // Reproduce a host clock ahead of PostgreSQL without moving the DB clock
      // or changing timers used for lock observation. The old host-clock actor
      // makes this same interleaving fail with reauth_required.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(sessionCreatedAt.getTime() + 60_000));
      expect(await scheduleSearchDeletion({ userId: f.people.buyer, sessionCreatedAt: new Date() }, f.search.id, "Home", crypto.randomUUID()))
        .toEqual({ ok: false, code: "reauth_required" });
      expect((await observer.query("select deletion_request_id from searches where id=$1", [f.search.id])).rows)
        .toEqual([{ deletion_request_id: null }]);
      expect((await observer.query("select id from data_deletion_requests")).rows).toEqual([]);
      expectScheduled(await scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID()));
    } finally { vi.useRealTimers(); await blocker.query("rollback"); await Promise.allSettled([creation]); }
    expect(await creation).toEqual({ ok: false, code: "search_cap" });
    expect(await undoSearchDeletion(actor(f.people.buyer), f.search.id)).toEqual({ ok: true });
    expect((await observer.query("select count(*)::int as n from searches where owner_user_id=$1", [f.people.buyer])).rows[0].n).toBe(5);
  });

  it("undo wins before the deadline: a worker with a stale due candidate cannot reclaim the cancelled request", async () => {
    const f = await commandFixture();
    const scheduled = await scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    expectScheduled(scheduled);
    await observer.query("insert into data_rights_runtime (worker_origin,project_id,generation) values ($1,$2,1)", [authority.origin, authority.projectId]);
    // A fixture-only trigger holds cancellation after its deadline CAS succeeded,
    // before commit. This gives the actual worker a stale pending candidate.
    await observer.query(`create function rlt140_cancel_barrier() returns trigger language plpgsql as $$
      begin if new.state = 'cancelled' then perform pg_advisory_xact_lock(140,1); end if; return new; end $$`);
    await observer.query("create trigger rlt140_cancel_barrier before update on data_deletion_requests for each row execute function rlt140_cancel_barrier()");
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(140,1)");
    await observer.query("update data_deletion_requests set purge_after=clock_timestamp()+interval '3 seconds' where id=$1", [scheduled.requestId]);
    const undoing = undoSearchDeletion(actor(f.people.buyer), f.search.id);
    const workers: ReturnType<typeof runSearchErasureWorker>[] = [];
    try {
      await waitingFor('update data_deletion_requests');
      await vi.waitFor(async () => {
        expect((await observer.query("select clock_timestamp() >= purge_after as due from data_deletion_requests where id=$1", [scheduled.requestId])).rows[0].due).toBe(true);
      }, { timeout: 6000, interval: 10 });
      workers.push(runSearchErasureWorker({ db: getDb(), authority, requestId: scheduled.requestId }));
      await waitingFor('for (no key )?update of u');
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([undoing, ...workers]);
      await observer.query("drop trigger rlt140_cancel_barrier on data_deletion_requests");
      await observer.query("drop function rlt140_cancel_barrier()");
    }
    expect(await undoing).toEqual({ ok: true });
    expect(await workers[0]).toMatchObject({ code: "ok", erased: 0 });
    expect((await observer.query("select state from data_deletion_requests where id=$1", [scheduled.requestId])).rows[0].state).toBe("cancelled");
    expect((await observer.query("select deletion_request_id from searches where id=$1", [f.search.id])).rows[0].deletion_request_id).toBeNull();
  });

  it("the worker wins the claim: a waiting undo cannot restore an erasing search", async () => {
    const f = await commandFixture();
    const scheduled = await scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    expectScheduled(scheduled);
    await observer.query("insert into data_rights_runtime (worker_origin,project_id,generation) values ($1,$2,1)", [authority.origin, authority.projectId]);
    await observer.query("update data_deletion_requests set requested_at=now()-interval '8 days',purge_after=now()-interval '1 day' where id=$1", [scheduled.requestId]);
    await observer.query(`create function rlt140_claim_barrier() returns trigger language plpgsql as $$
      begin if old.state='pending' and new.state='erasing' then perform pg_advisory_xact_lock(140,2); end if; return new; end $$`);
    await observer.query("create trigger rlt140_claim_barrier before update on data_deletion_requests for each row execute function rlt140_claim_barrier()");
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(140,2)");
    const worker = runSearchErasureWorker({ db: getDb(), authority, requestId: scheduled.requestId, maxPages: 1 });
    const undos: ReturnType<typeof undoSearchDeletion>[] = [];
    try {
      await waitingFor('update data_deletion_requests');
      undos.push(undoSearchDeletion(actor(f.people.buyer), f.search.id));
      await waitingFor('"user".*for (no key )?update');
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([worker, ...undos]);
      await observer.query("drop trigger rlt140_claim_barrier on data_deletion_requests");
      await observer.query("drop function rlt140_claim_barrier()");
    }
    expect(await worker).toMatchObject({ code: "ok", erased: 0 });
    expect(await undos[0]).toEqual({ ok: false, code: "deletion_too_late" });
    expect((await observer.query("select state from data_deletion_requests where id=$1", [scheduled.requestId])).rows[0].state).toBe("erasing");
  });

  it.each(["schedule", "rename"] as const)("a partner's Step assigned to the buyer commits without an FK deadlock against %s", async operation => {
    const f = await commandFixture();
    await observer.query(`create function rlt140_step_barrier() returns trigger language plpgsql as $$
      begin perform pg_advisory_xact_lock(140,3); return new; end $$`);
    await observer.query("create trigger rlt140_step_barrier before insert on steps for each row execute function rlt140_step_barrier()");
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(140,3)");
    const step = createStep(f.people.partner, f.search.id, {
      title: "Confirm closing", reason: "Household task", domain: "general", ownerRole: "buyer", assignedUserId: f.people.buyer,
    });
    const edits: Promise<unknown>[] = [];
    try {
      await waitingFor('insert into "steps"');
      edits.push(operation === "schedule"
        ? scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID())
        : renameSearch(f.people.buyer, f.search.id, "Renamed"));
      await waitingFor('searches');
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([step, ...edits]);
      await observer.query("drop trigger rlt140_step_barrier on steps");
      await observer.query("drop function rlt140_step_barrier()");
    }
    expect(await step).toEqual({ ok: true, stepId: expect.any(String) });
    if (operation === "schedule") expectScheduled(await edits[0]);
    else expect(await edits[0]).toEqual({ ok: true, searchId: f.search.id });
    expect((await observer.query("select assigned_user_id from steps where plan_id in (select id from plans where search_id=$1)", [f.search.id])).rows).toEqual([{ assigned_user_id: f.people.buyer }]);
  });
});
