// Only the guarded disposable PostgreSQL fixture is used. No DATABASE_URL is read.
import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { requireMember } from "../../lib/authz";
import { acceptInvite } from "../../lib/invites";
import { leaveSearch } from "../../lib/members";
import { ensurePlan } from "../../lib/plans/commands";
import { createStep, updateStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

let pool: Pool;
let admin: PoolClient;
let blocker: PoolClient;
let blockerPid: number;
const applicationName = "rlt139-leave-search-race";

// Observe the actual blocking backend; no sleep determines which command wins.
async function waitingOn(pid: number, query: string) {
  let waiterPid = 0;
  await vi.waitFor(async () => {
    const result = await admin.query<{ pid: number }>(`
      select pid from pg_stat_activity
      where application_name = $1 and wait_event_type = 'Lock'
        and $2 = any(pg_blocking_pids(pid)) and query ~* $3
    `, [applicationName, pid, query]);
    expect(result.rows).toHaveLength(1);
    waiterPid = result.rows[0].pid;
  }, { timeout: 5_000, interval: 10 });
  return waiterPid;
}

async function pendingInvite(f: Awaited<ReturnType<typeof commandFixture>>) {
  const token = randomBytes(32).toString("hex");
  const [invite] = await drizzle(pool, { schema }).insert(schema.invitations).values({
    searchId: f.search.id, email: "partner@example.com", role: "partner",
    tokenHash: createHash("sha256").update(token).digest("hex"),
    invitedByUserId: f.people.buyer, expiresAt: new Date(Date.now() + 86_400_000),
  }).returning();
  return { token, invite };
}

async function expectLeft(searchId: string, userId: string) {
  const membership = await admin.query(
    "select removed_at from memberships where search_id=$1 and user_id=$2", [searchId, userId],
  );
  expect(membership.rows).toHaveLength(1);
  expect(membership.rows[0].removed_at).toBeInstanceOf(Date);
  expect(await requireMember(userId, searchId)).toEqual({ ok: false, code: "not_found" });
}

describe("docs/specs/search-management.md — Leave races on local PostgreSQL (RLT-139)", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = applicationName;
    admin = await pool.connect();
    blocker = await pool.connect();
    blockerPid = (await blocker.query("select pg_backend_pid() as pid")).rows[0].pid;
    expect((await admin.query("select pg_backend_pid() as pid")).rows[0].pid).not.toBe(blockerPid);
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  }, 60_000);

  afterAll(async () => {
    setTestDb(null);
    await blocker?.query("rollback").catch(() => {});
    try { blocker?.release(true); } catch {}
    try { admin?.release(true); } catch {}
    await pool?.end().catch(() => {});
  });

  beforeEach(async () => {
    // Fail before acquiring blockers when the command has not been implemented yet.
    expect(leaveSearch).toBeTypeOf("function");
    await admin.query("truncate table public.searches cascade");
    await admin.query('delete from public."user"');
  });

  it("Leave wins against invite acceptance: the pending invite cannot restore the departing member", async () => {
    const f = await commandFixture();
    const { token, invite } = await pendingInvite(f);
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const leaving = leaveSearch(f.people.partner, f.search.id);
    const accepting: Promise<Awaited<ReturnType<typeof acceptInvite>>>[] = [];
    try {
      const leavePid = await waitingOn(blockerPid, "plans");
      accepting.push(acceptInvite(f.people.partner, token));
      await waitingOn(leavePid, "memberships");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([leaving, ...accepting]);
    }
    expect(await leaving).toEqual({ ok: true });
    expect(await accepting[0]).toEqual({ ok: false, code: "invite_revoked" });
    await expectLeft(f.search.id, f.people.partner);
    const row = (await admin.query("select accepted_at, revoked_at from invitations where id=$1", [invite.id])).rows[0];
    expect(row.accepted_at).toBeNull();
    expect(row.revoked_at).toBeInstanceOf(Date);
  });

  it("Invite acceptance wins against Leave: membership locks precede invitation CAS without a deadlock", async () => {
    const f = await commandFixture();
    const { token, invite } = await pendingInvite(f);
    await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from invitations where id=$1 for update", [invite.id]);
    const accepting = acceptInvite(f.people.partner, token);
    const leaving: Promise<Awaited<ReturnType<typeof leaveSearch>>>[] = [];
    try {
      const acceptPid = await waitingOn(blockerPid, "update.*invitations");
      leaving.push(leaveSearch(f.people.partner, f.search.id));
      await waitingOn(acceptPid, "memberships");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([accepting, ...leaving]);
    }
    expect(await accepting).toEqual({ ok: true, searchId: f.search.id });
    expect(await leaving[0]).toEqual({ ok: true });
    await expectLeft(f.search.id, f.people.partner);
    const row = (await admin.query("select accepted_at, revoked_at from invitations where id=$1", [invite.id])).rows[0];
    expect(row.accepted_at).toBeInstanceOf(Date);
    expect(row.revoked_at).toBeNull();
    expect(await acceptInvite(f.people.partner, token)).toEqual({ ok: false, code: "invite_revoked" });
  });

  it("Assignment wins the Plan lock before Leave: Leave clears the newly assigned unfinished Step", async () => {
    const f = await commandFixture();
    const step = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss inspection", reason: "Prepare together", ownerRole: "partner", domain: "general",
    });
    if (!step.ok) throw new Error(step.code);
    await blocker.query("begin");
    await blocker.query("select id from steps where id=$1 for update", [step.stepId]);
    const assigning = updateStep(f.people.buyer, f.search.id, step.stepId, { assignedUserId: f.people.partner });
    const leaving: Promise<Awaited<ReturnType<typeof leaveSearch>>>[] = [];
    try {
      const assignPid = await waitingOn(blockerPid, "steps");
      leaving.push(leaveSearch(f.people.partner, f.search.id));
      await waitingOn(assignPid, "plans");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([assigning, ...leaving]);
    }
    expect(await assigning).toMatchObject({ ok: true, stepId: step.stepId });
    expect(await leaving[0]).toEqual({ ok: true });
    await expectLeft(f.search.id, f.people.partner);
    expect((await admin.query("select assigned_user_id from steps where id=$1", [step.stepId])).rows[0].assigned_user_id).toBeNull();
  });

  it("Leave wins the Plan lock before assignment: the waiting assignment cannot target a former member", async () => {
    const f = await commandFixture();
    const step = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss inspection", reason: "Prepare together", ownerRole: "partner", domain: "general",
    });
    if (!step.ok) throw new Error(step.code);
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const leaving = leaveSearch(f.people.partner, f.search.id);
    const assigning: Promise<Awaited<ReturnType<typeof updateStep>>>[] = [];
    try {
      const leavePid = await waitingOn(blockerPid, "plans");
      assigning.push(updateStep(f.people.buyer, f.search.id, step.stepId, { assignedUserId: f.people.partner }));
      await waitingOn(leavePid, "plans");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([leaving, ...assigning]);
    }
    expect(await leaving).toEqual({ ok: true });
    expect(await assigning[0]).toEqual({ ok: false, code: "not_found" });
    await expectLeft(f.search.id, f.people.partner);
    expect((await admin.query("select assigned_user_id from steps where id=$1", [step.stepId])).rows[0].assigned_user_id).toBeNull();
  });
});
