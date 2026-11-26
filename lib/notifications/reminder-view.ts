import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { notificationOpportunities, notificationPreferences, notificationRuntime, notificationUsers, plans, steps, user } from "../db/schema";
import { uuidPattern } from "../deals/context";
import { isSuppressed } from "../email/meter";
import { mailKeyring } from "../email/keys";
import { accessEpochKey, notificationAccess } from "./preferences";
import { readReminderStep } from "./reminders";
import { notificationSenderReady } from "./envelopes";
import type { PlanScreenRow } from "../plans/screen";
import { reminderCopy } from "../copy/notifications";

export type ReminderStepView = {
  id: string; title: string; dueOn: string; needsOwner: boolean; canEnable: boolean;
  personal: "eligible" | "off" | "not_recipient" | "time_zone_missing" | "delivery_stopped";
  outcome: "none" | "not_sent" | "accepted" | "delivered";
  zone: string | null; cutoff: string | null;
};
export type ReminderView = {
  searchId: string; label: "Plan reminders" | "Deal updates"; household: boolean;
  remindersAllowed: boolean; canCopy: boolean; stopAll: boolean; reminders: boolean; copies: boolean;
  service: "available" | "unavailable" | "delayed"; deliveryStopped: boolean;
  steps: ReminderStepView[];
};

type RuntimeHealth = Pick<typeof notificationRuntime.$inferSelect, "senderOrigin" | "projectId" | "lastSuccessAt" | "pauseReason" | "pausedUntil" | "runStartedAt" | "leaseToken" | "leaseExpiresAt">;
function serviceHealth(runtime: RuntimeHealth | undefined, now: Date): ReminderView["service"] {
  if (!runtime?.senderOrigin || !runtime.projectId || !runtime.lastSuccessAt) return "unavailable";
  if (runtime.pauseReason && (!runtime.pausedUntil || runtime.pausedUntil > now)) return "unavailable";
  if (process.env.VERCEL_ENV === "production" && !notificationSenderReady(runtime)) return "unavailable";
  const stale = now.getTime() - runtime.lastSuccessAt.getTime() > 36 * 3_600_000;
  const activeLease = !!runtime.leaseToken && !!runtime.leaseExpiresAt && runtime.leaseExpiresAt > now;
  const incomplete = !!runtime.runStartedAt && runtime.runStartedAt > runtime.lastSuccessAt && !activeLease;
  return stale || incomplete ? "delayed" : "available";
}
function personalOutcome(state: string | null, expiresAt: Date | null, now: Date): ReminderStepView["outcome"] {
  if (state === "unknown" || state === "failed" || state === "skipped") return "not_sent";
  if (state === "accepted" || state === "delivered") return state;
  return expiresAt && expiresAt <= now ? "not_sent" : "none";
}

export type StepReminderNotice = { reminders: boolean; service: ReminderView["service"]; needsOwner: boolean; canEnable: boolean; outcome: ReminderStepView["outcome"] };
type AuthorizedStep = Pick<PlanScreenRow, "id" | "ownerRole" | "assignedUserId" | "dueOn" | "readOnlyReason" | "status">;

/** Compose after Step-detail authorization. One bounded read; no CORE/date reads. */
export async function readStepReminderNotice(actorId: string, searchId: string, row: AuthorizedStep, now = new Date()): Promise<StepReminderNotice | null> {
  if (!uuidPattern.test(searchId) || !uuidPattern.test(row.id) || !row.dueOn || row.readOnlyReason || !["todo", "in_progress"].includes(row.status)) return null;
  type RawRuntime = { [K in keyof RuntimeHealth]: RuntimeHealth[K] extends Date | null ? Date | string | null : RuntimeHealth[K] };
  type Result = RawRuntime & { role: "buyer" | "partner"; reminders: boolean; opportunityState: string | null; opportunityExpiresAt: Date | string | null };
  const result = await getDb().execute<Result>(sql`
    select m.role,
      coalesce(not coalesce(nu.stop_all, false) and np.reminders
        and np.access_epoch->>'membershipId' = m.id::text
        and (np.access_epoch->>'inviteEpoch') is not distinct from (
          select i.id::text from public.invitations i join public."user" u on u.id = ${actorId}
          where i.search_id = ${searchId} and i.email = lower(trim(u.email)) and i.accepted_at is not null
          order by i.accepted_at desc, i.id desc limit 1
        ), false) as reminders,
      r.sender_origin as "senderOrigin", r.project_id as "projectId", r.last_success_at as "lastSuccessAt",
      r.pause_reason as "pauseReason", r.paused_until as "pausedUntil", r.run_started_at as "runStartedAt",
      r.lease_token as "leaseToken", r.lease_expires_at as "leaseExpiresAt",
      opportunity.state as "opportunityState", opportunity.expires_at as "opportunityExpiresAt"
    from public.steps s join public.plans pl on pl.id = s.plan_id and pl.search_id = ${searchId}
    join public.searches scope on scope.id = pl.search_id and scope.deletion_request_id is null
    join public.memberships m on m.search_id = pl.search_id and m.user_id = ${actorId}
      and m.removed_at is null and m.role in ('buyer', 'partner')
    left join public.notification_preferences np on np.search_id = pl.search_id and np.user_id = ${actorId}
    left join public.notification_users nu on nu.user_id = ${actorId}
    left join public.notification_runtime r on r.id = 1
    left join lateral (
      select o.state, o.expires_at from public.notification_opportunities o
      where o.step_id = ${row.id} and o.search_id = ${searchId} and o.user_id = ${actorId}
        and o.due_on = ${row.dueOn}::date and o.kind = 'reminder'
      order by o.lead asc limit 1
    ) opportunity on true
    where s.id = ${row.id} and s.due_on = ${row.dueOn}::date and s.status in ('todo', 'in_progress')
    limit 1
  `);
  const current = result.rows[0];
  if (!current) return null;
  // Raw execute bypasses Drizzle's column decoders (PGlite returns timestamp
  // strings). Normalize at this boundary before comparing runtime or expiry.
  const timestamp = (value: Date | string | null) => value === null ? null : new Date(value);
  const runtime = { ...current, lastSuccessAt: timestamp(current.lastSuccessAt), pausedUntil: timestamp(current.pausedUntil),
    runStartedAt: timestamp(current.runStartedAt), leaseExpiresAt: timestamp(current.leaseExpiresAt) };
  const needsOwner = row.assignedUserId === null && row.ownerRole !== "buyer" && row.ownerRole !== "partner";
  return { reminders: current.reminders, service: serviceHealth(runtime, now), needsOwner,
    canEnable: needsOwner && current.role === "buyer" && !current.reminders,
    outcome: personalOutcome(current.opportunityState, timestamp(current.opportunityExpiresAt), now) };
}

// No election, runtime initialization, participant repair, opportunity capture or
// delivery occurs here. Never serialize the private CORE context or recipient IDs.
export async function getReminderView(actorId: string, searchId: string, options: { now?: Date } = {}): Promise<ReminderView | null> {
  if (!actorId || !uuidPattern.test(searchId)) return null;
  const now = options.now ?? new Date();
  return getDb().transaction(async tx => {
    const access = await notificationAccess(tx, actorId, searchId);
    if (!access) return null;
    const [account] = await tx.select({ email: user.email }).from(user).where(eq(user.id, actorId));
    if (!account) return null;
    const [state] = await tx.select({ stopAll: notificationUsers.stopAll }).from(notificationUsers).where(eq(notificationUsers.userId, actorId));
    const [pref] = await tx.select().from(notificationPreferences).where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actorId)));
    const fresh = !!pref && accessEpochKey(pref.accessEpoch) === accessEpochKey(access.epoch);
    const stopAll = state?.stopAll ?? false;
    const reminders = fresh && !stopAll && access.remindersAllowed && pref.reminders;
    const copies = reminders && access.household && pref.copies;
    const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1));
    let deliveryStopped = false;
    let keysReady = false;
    try { mailKeyring("MAIL_HASH_KEY"); mailKeyring("MAIL_UNSUBSCRIBE_KEY"); keysReady = true; } catch { /* readable without mail configuration */ }
    if (keysReady) deliveryStopped = await isSuppressed(tx, account.email);
    const service = serviceHealth(runtime, now);
    const result: ReminderView = { searchId, label: access.household ? reminderCopy.title : reminderCopy.dealTitle, household: access.household,
      remindersAllowed: access.remindersAllowed, canCopy: access.household && access.remindersAllowed,
      stopAll, reminders, copies, service, deliveryStopped, steps: [] };
    if (!access.remindersAllowed) return result;
    const ids = await tx.select({ id: steps.id }).from(steps).innerJoin(plans, eq(plans.id, steps.planId))
      .where(eq(plans.searchId, searchId)).orderBy(steps.id);
    const own = await tx.select().from(notificationOpportunities).where(and(eq(notificationOpportunities.searchId, searchId), eq(notificationOpportunities.userId, actorId), eq(notificationOpportunities.kind, "reminder")));
    for (const { id } of ids) {
      const row = await readReminderStep(tx, actorId, searchId, id, now);
      if (!row || !row.actionable || !row.hasDateEvidence || !row.step.dueOn) continue;
      // The most recent lead (day-of before day-before before three-days) owns
      // this status. An older acceptance cannot mask a later missed notice.
      const latest = own.filter(item => item.stepId === id && item.dueOn === row.step.dueOn).sort((a, b) => a.lead! - b.lead!)[0];
      const outcome = personalOutcome(latest?.state ?? null, latest?.expiresAt ?? null, now);
      result.steps.push({ id, title: row.step.title, dueOn: row.step.dueOn,
        needsOwner: row.needsOwner, canEnable: row.needsOwner && row.ctx.role === "buyer" && !reminders,
        personal: !reminders ? "off" : deliveryStopped ? "delivery_stopped" : !row.recipient ? "not_recipient" : row.date.timed && row.date.missing ? "time_zone_missing" : "eligible",
        outcome, zone: row.date.zone, cutoff: row.date.cutoff?.toISOString() ?? null });
    }
    return result;
  });
}
