// Only the guarded disposable PostgreSQL fixture is used. No DATABASE_URL is read.
import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { requireMember } from "../../lib/authz";
import { createDeal } from "../../lib/deals/commands";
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

async function pendingInvite(f: Awaited<ReturnType<typeof commandFixture>>, role: "partner" | "agent" = "partner") {
  const token = randomBytes(32).toString("hex");
  const [invite] = await drizzle(pool, { schema }).insert(schema.invitations).values({
    searchId: f.search.id, email: `${role}@example.com`, role: role === "agent" ? "realtor" : role,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    invitedByUserId: f.people.buyer, expiresAt: new Date(Date.now() + 86_400_000),
  }).returning();
  return { token, invite };
}

async function agentDealFixture() {
  const f = await commandFixture();
  const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
  if (!deal.ok) throw new Error(deal.code);
  const participant = await admin.query(
    "select id, removed_at from participants where deal_id=$1 and user_id=$2", [deal.dealId, f.people.agent],
  );
  expect(participant.rows).toHaveLength(1);
  expect(participant.rows[0].removed_at).toBeNull();
  return { ...f, dealId: deal.dealId, participantId: participant.rows[0].id as string };
}

async function expectParticipantRevoked(participantId: string) {
  // Read physical state directly: domain access/assignment commands can repair stale Participants.
  const participant = await admin.query("select removed_at from participants where id=$1", [participantId]);
  expect(participant.rows).toHaveLength(1);
  expect(participant.rows[0].removed_at).toBeInstanceOf(Date);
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
    const f = await agentDealFixture();
    const { token, invite } = await pendingInvite(f, "agent");
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const leaving = leaveSearch(f.people.agent, f.search.id);
    const accepting: Promise<Awaited<ReturnType<typeof acceptInvite>>>[] = [];
    try {
      // Intentionally wait past 0013's 2s lock_timeout into the command fallback.
      // During the trigger wait pg_stat_activity shows UPDATE memberships, not plans.
      const leavePid = await waitingOn(blockerPid, "plans");
      accepting.push(acceptInvite(f.people.agent, token));
      await waitingOn(leavePid, "memberships");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([leaving, ...accepting]);
    }
    expect(await leaving).toEqual({ ok: true });
    expect(await accepting[0]).toEqual({ ok: false, code: "invite_revoked" });
    // Invite denial does not reconcile Participants, so a missing fallback stays visible here.
    await expectParticipantRevoked(f.participantId);
    await expectLeft(f.search.id, f.people.agent);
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
      // The trigger first waits under UPDATE memberships; plans appears after its 2s timeout.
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
    const f = await agentDealFixture();
    const step = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss inspection", reason: "Prepare together", ownerRole: "agent", domain: "general",
      dealId: f.dealId, assignedUserId: f.people.agent,
    });
    if (!step.ok) throw new Error(step.code);
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const leaving = leaveSearch(f.people.agent, f.search.id);
    const assigning: Promise<Awaited<ReturnType<typeof updateStep>>>[] = [];
    try {
      // This intentionally exercises fallback after 0013's contained 2s Plan-lock timeout.
      const leavePid = await waitingOn(blockerPid, "plans");
      assigning.push(updateStep(f.people.buyer, f.search.id, step.stepId, { assignedUserId: f.people.agent }));
      await waitingOn(leavePid, "plans");
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([leaving, ...assigning]);
    }
    expect(await leaving).toEqual({ ok: true });
    expect(await assigning[0]).toEqual({ ok: false, code: "not_found" });
    await expectLeft(f.search.id, f.people.agent);
    await expectParticipantRevoked(f.participantId);
    expect((await admin.query("select assigned_user_id from steps where id=$1", [step.stepId])).rows[0].assigned_user_id).toBeNull();
  });

  it("Leave revokes the agent's Participant through the real membership trigger when the Plan blocker is released", async () => {
    const f = await agentDealFixture();
    const step = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss inspection", reason: "Prepare together", ownerRole: "agent", domain: "general",
      dealId: f.dealId, assignedUserId: f.people.agent,
    });
    if (!step.ok) throw new Error(step.code);
    const plan = await ensurePlan(f.search.id);
    try {
      // Transient fixture only. A direct fallback UPDATE has depth 1 and cannot mark success.
      // The marker rolls back with 0013's exception subtransaction if the trigger fails later.
      await admin.query(`
        create table public.rlt139_leave_trigger_audit (participant_id uuid not null);
        create function public.rlt139_mark_leave_trigger() returns trigger language plpgsql as $$
        begin
          if pg_trigger_depth() > 1 and old.removed_at is null and new.removed_at is not null then
            insert into public.rlt139_leave_trigger_audit values (new.id);
          end if;
          return new;
        end $$;
        create trigger rlt139_mark_leave_trigger after update on public.participants
          for each row execute function public.rlt139_mark_leave_trigger();
      `);
      await blocker.query("begin");
      await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
      const leaving = leaveSearch(f.people.agent, f.search.id);
      try {
        // Observe the trigger's outer statement, then release before its 2s timeout.
        // Matching plans here would instead prove only that the fallback had started.
        await waitingOn(blockerPid, 'update.*"memberships"');
      } finally {
        await blocker.query("rollback");
        await Promise.allSettled([leaving]);
      }
      expect(await leaving).toEqual({ ok: true });
      expect((await admin.query("select participant_id from public.rlt139_leave_trigger_audit")).rows)
        .toEqual([{ participant_id: f.participantId }]);
      await expectParticipantRevoked(f.participantId);
      await expectLeft(f.search.id, f.people.agent);
      expect((await admin.query("select assigned_user_id from steps where id=$1", [step.stepId])).rows[0].assigned_user_id).toBeNull();
    } finally {
      await admin.query(`
        drop trigger if exists rlt139_mark_leave_trigger on public.participants;
        drop function if exists public.rlt139_mark_leave_trigger();
        drop table if exists public.rlt139_leave_trigger_audit;
      `);
    }
  });
});
