import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { deals, notificationPreferences, notificationUsers, participants, plans, type NotificationAccessEpoch } from "../db/schema";
import { currentInviteEpoch, currentMember, planContext, uuidPattern } from "../deals/context";
import { databaseNow } from "../email/meter";
import type { DomainTx } from "../plans/commands";

export function accessEpochKey(epoch: NotificationAccessEpoch | null | undefined) {
  // Consent survives Deal enrollment; scope grant intervals belong to digest access checks.
  return epoch ? JSON.stringify([epoch.membershipId, epoch.inviteEpoch]) : "";
}

export async function lockNotificationUser(tx: DomainTx, userId: string) {
  await tx.insert(notificationUsers).values({ userId }).onConflictDoNothing();
  const [state] = await tx.select().from(notificationUsers).where(eq(notificationUsers.userId, userId)).for("update");
  return state;
}
export async function notificationAccess(tx: DomainTx, userId: string, searchId: string, continueScan?: () => void) {
  continueScan?.();
  if (!await searchAvailable(tx, searchId)) return null;
  const member = await currentMember(tx, searchId, userId);
  const inviteEpoch = await currentInviteEpoch(tx, searchId, userId);
  const effective: NotificationAccessEpoch["participants"] = [];
  const candidates = await tx.select({ id: participants.id, dealId: participants.dealId, createdAt: participants.createdAt })
    .from(participants).innerJoin(deals, eq(deals.id, participants.dealId)).innerJoin(plans, eq(plans.id, deals.planId))
    .where(and(eq(plans.searchId, searchId), eq(participants.userId, userId))).orderBy(participants.id);
  for (const candidate of candidates) {
    continueScan?.();
    const context = await planContext(tx, userId, searchId, candidate.dealId, new Set());
    continueScan?.();
    if (context.ok && context.active.some(p => p.id === candidate.id)) effective.push({ id: candidate.id, dealId: candidate.dealId, grantedAt: candidate.createdAt.toISOString() });
  }
  if (!member && !effective.length) return null;
  const epoch: NotificationAccessEpoch = { membershipId: member?.id ?? null, inviteEpoch,
    grantedAt: member?.createdAt.toISOString() ?? effective.reduce((a, p) => p.grantedAt > a ? p.grantedAt : a, ""), participants: effective };
  return { epoch, household: member?.role === "buyer" || member?.role === "partner", remindersAllowed: member?.role !== "family" };
}
export const preferenceInput = z.strictObject({ reminders: z.boolean(), digest: z.boolean(), copies: z.boolean() });
const reminderInput = preferenceInput.omit({ digest: true });
export async function savePreferences(actor: string | null, searchId: string, input: unknown, options: { preserveEffectiveDigest?: boolean } = {}) {
  if (!actor) return { ok: false as const, code: "unauthenticated" };
  const parsed = options.preserveEffectiveDigest ? reminderInput.safeParse(input) : preferenceInput.safeParse(input);
  if (!uuidPattern.test(searchId) || !parsed.success) return { ok: false as const, code: "validation" };
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, actor, searchId)) return { ok: false as const, code: "not_found" };
    let access = await notificationAccess(tx, actor, searchId);
    if (!access) return { ok: false as const, code: "not_found" };
    const state = await lockNotificationUser(tx, actor);
    // Only the reminder-only server action uses this mode. Re-read scope after
    // the serialization lock: a membership epoch may have changed while waiting.
    if (options.preserveEffectiveDigest) access = await notificationAccess(tx, actor, searchId);
    if (!access) return { ok: false as const, code: "not_found" };
    const wanted = { ...parsed.data, digest: "digest" in parsed.data && parsed.data.digest === true };
    // Preserve the original three-argument path, including its early denials.
    if (!options.preserveEffectiveDigest && ((state.stopAll && (wanted.reminders || wanted.digest)) || (wanted.reminders && !access.remindersAllowed) || (wanted.copies && (!access.household || !wanted.reminders)))) return { ok: false as const, code: "forbidden" };
    const [old] = await tx.select().from(notificationPreferences).where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actor)));
    const fresh = accessEpochKey(old?.accessEpoch) !== accessEpochKey(access.epoch);
    if (options.preserveEffectiveDigest) {
      wanted.digest = !state.stopAll && !fresh && old?.digest === true;
      if ((state.stopAll && (wanted.reminders || wanted.digest)) || (wanted.reminders && !access.remindersAllowed) || (wanted.copies && (!access.household || !wanted.reminders))) return { ok: false as const, code: "forbidden" };
    }
    const now = await databaseNow(tx);
    const values = { ...wanted, copies: wanted.reminders && wanted.copies,
      remindersEnabledAt: wanted.reminders ? (!fresh && old?.reminders ? old.remindersEnabledAt : now) : null,
      digestEnabledAt: wanted.digest ? (!fresh && old?.digest ? old.digestEnabledAt : now) : null,
      reminderCopyVersion: wanted.reminders ? 1 : null, digestCopyVersion: wanted.digest ? 1 : null,
      accessEpoch: access.epoch, revision: (old?.revision ?? 0) + 1 };
    const [preference] = await tx.insert(notificationPreferences).values({ searchId, userId: actor, ...values })
      .onConflictDoUpdate({ target: [notificationPreferences.searchId, notificationPreferences.userId], set: values }).returning();
    return { ok: true as const, preference };
  });
}
async function clearSubscriptions(tx: DomainTx, userId: string) {
  await tx.update(notificationPreferences).set({ reminders: false, digest: false, copies: false, revision: sql`${notificationPreferences.revision} + 1` }).where(eq(notificationPreferences.userId, userId));
}
export async function stopOptionalEmail(actor: string) {
  return getDb().transaction(async tx => {
    await lockNotificationUser(tx, actor);
    await tx.update(notificationUsers).set({ stopAll: true, disabledAt: await databaseNow(tx), revision: sql`${notificationUsers.revision} + 1` }).where(eq(notificationUsers.userId, actor));
    await clearSubscriptions(tx, actor);
  });
}
export async function resumeOptionalEmail(actor: string) {
  return getDb().transaction(async tx => {
    await lockNotificationUser(tx, actor);
    await clearSubscriptions(tx, actor);
    await tx.update(notificationUsers).set({ stopAll: false, disabledAt: null, revision: sql`${notificationUsers.revision} + 1` }).where(eq(notificationUsers.userId, actor));
  });
}
export async function preferenceExists(preferenceId: string) {
  const [preference] = await getDb().select({ id: notificationPreferences.id }).from(notificationPreferences)
    .where(eq(notificationPreferences.id, preferenceId));
  return !!preference;
}
export async function disablePreference(preferenceId: string, kinds: "reminders" | "digest" | "both", all: boolean) {
  return getDb().transaction(async tx => {
    const [pref] = await tx.select().from(notificationPreferences).where(eq(notificationPreferences.id, preferenceId));
    if (!pref) return false;
    await lockNotificationUser(tx, pref.userId);
    // The token stays bound to this row, including after waiting on another preference write.
    const [current] = await tx.select({ id: notificationPreferences.id }).from(notificationPreferences)
      .where(eq(notificationPreferences.id, preferenceId)).for("update");
    if (!current) return false;
    if (all) {
      await tx.update(notificationUsers).set({ stopAll: true, disabledAt: await databaseNow(tx), revision: sql`${notificationUsers.revision} + 1` }).where(eq(notificationUsers.userId, pref.userId));
      await clearSubscriptions(tx, pref.userId);
    } else {
      await tx.update(notificationPreferences).set({
        ...(kinds !== "digest" ? { reminders: false, copies: false } : {}),
        ...(kinds !== "reminders" ? { digest: false } : {}), revision: sql`${notificationPreferences.revision} + 1`,
      }).where(eq(notificationPreferences.id, preferenceId));
    }
    return true;
  });
}
