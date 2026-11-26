import { searchAvailable } from "../data-rights/guards";
import { and, eq, inArray, or } from "drizzle-orm";
import { getDb } from "../db/client";
import { mailAttempts, notificationDeliveries, notificationOpportunities, notificationPreferences, notificationUsers, searches, user, searchChanges, notificationWarningObservations, notificationDigestItems, steps, plans } from "../db/schema";
import { lockMailRuntime } from "../email/meter";
import { logEvent } from "../log";
import { recipientHashes } from "../email/keys";
import type { DomainTx } from "../plans/commands";

// Inventory for TRUST's adapter registry when it lands. Scoped FKs cascade;
// pseudonymous exceptions never grant access or enter household exports.
export const notificationDataRights = [
  { table: "notification_runtime", export: "excluded: service configuration", erase: "no household association" },
  { table: "notification_users", export: "recipient only", erase: "user cascade" },
  { table: "notification_preferences", export: "recipient only", erase: "search/user cascade" },
  { table: "notification_opportunities", export: "recipient only", erase: "search/user/Step cascade" },
  { table: "notification_deliveries", export: "recipient only", erase: "search/user cascade" },
  { table: "search_changes", export: "excluded: internal content-free journal; feed uses current scope guards", erase: "search/resource cascade; actor SET NULL" },
  { table: "notification_warning_observations", export: "excluded: internal current Step warning baseline", erase: "Step cascade" },
  { table: "notification_digest_items", export: "recipient only: internal consumed identities excluded from export", erase: "search/user/opportunity/envelope cascade" },
  { table: "mail_attempts", export: "excluded: anti-abuse", erase: "drop user/provider/envelope correlation; retain HMAC and reservation up to 31 days" },
  { table: "mail_suppressions", export: "excluded: anti-abuse", erase: "HMAC only, until reviewed clearance" },
  { table: "mail_webhook_receipts", export: "excluded: anti-abuse", erase: "no user/scope FK; minimal pseudonymous receipt up to 90 days" },
] as const;

export async function exportOwnNotifications(actor: string, searchId: string) {
  const db = getDb();
  if (!await searchAvailable(db, searchId)) return null;
  const [owned] = await db.select({ id: searches.id }).from(searches).where(and(eq(searches.id, searchId), eq(searches.ownerUserId, actor)));
  if (!owned) return null;
  const prefs = await db.select({ reminders: notificationPreferences.reminders, digest: notificationPreferences.digest, copies: notificationPreferences.copies,
    remindersEnabledAt: notificationPreferences.remindersEnabledAt, digestEnabledAt: notificationPreferences.digestEnabledAt,
    reminderCopyVersion: notificationPreferences.reminderCopyVersion, digestCopyVersion: notificationPreferences.digestCopyVersion,
    digestAccessBaseline: notificationPreferences.digestAccessBaseline,
  }).from(notificationPreferences).where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actor)));
  const outcomes = await db.select({ id: notificationDeliveries.id, batchOn: notificationDeliveries.batchOn, state: notificationDeliveries.state, reason: notificationDeliveries.reason }).from(notificationDeliveries).where(and(eq(notificationDeliveries.searchId, searchId), eq(notificationDeliveries.userId, actor)));
  const opportunityKeys = await db.select({ stepId: notificationOpportunities.stepId, dueOn: notificationOpportunities.dueOn, lead: notificationOpportunities.lead, kind: notificationOpportunities.kind, windowEnd: notificationOpportunities.windowEnd, state: notificationOpportunities.state }).from(notificationOpportunities).where(and(eq(notificationOpportunities.searchId, searchId), eq(notificationOpportunities.userId, actor)));
  const [global] = await db.select({ stopAll: notificationUsers.stopAll, disabledAt: notificationUsers.disabledAt }).from(notificationUsers).where(eq(notificationUsers.userId, actor));
  return { preferences: prefs, global: global ?? { stopAll: false, disabledAt: null }, outcomes, opportunities: opportunityKeys };
}

// Internal erasure adapter: TRUST calls this inside its authorized transaction,
// BEFORE locking or deleting any user, search or step row. Queue inserts take
// KEY SHARE on those roots while holding the shared runtime lock, so this hook
// must acquire runtime first. Retain shared quota history.
export async function eraseNotificationData(tx: DomainTx, target: { searchId: string; userId?: never } | { userId: string; searchId?: never }) {
  await lockMailRuntime(tx);
  const deliveryWhere = target.searchId ? eq(notificationDeliveries.searchId, target.searchId) : eq(notificationDeliveries.userId, target.userId!);
  const envelopes = await tx.select({ id: notificationDeliveries.id }).from(notificationDeliveries).where(deliveryWhere);
  const [account] = target.userId ? await tx.select({ email: user.email }).from(user).where(eq(user.id, target.userId)) : [];
  let hashes: ReturnType<typeof recipientHashes> = [];
  if (account) {
    try { hashes = recipientHashes(account.email); }
    catch { logEvent({ event: "notification.failed", msg: "", reason: "mail_key_unavailable" }); }
  }
  const attemptsWhere = or(target.userId ? eq(mailAttempts.userId, target.userId) : undefined,
    ...hashes.map(h => and(eq(mailAttempts.hashKeyVersion, h.version), eq(mailAttempts.recipientHash, h.hash))),
    envelopes.length ? inArray(mailAttempts.envelopeId, envelopes.map(e => e.id)) : undefined);
  if (attemptsWhere) await tx.update(mailAttempts).set({ userId: null, envelopeId: null, providerId: null }).where(attemptsWhere);
  // Match finalization: runtime, attempts, users, then deliveries. Hash lookup
  // failure only skips the additional mail-side correlation; scoped erasure wins.
  const affected = await tx.select({ userId: notificationPreferences.userId }).from(notificationPreferences).where(target.searchId ? eq(notificationPreferences.searchId, target.searchId) : eq(notificationPreferences.userId, target.userId!));
  const userIds = [...new Set([...affected.map(p => p.userId), ...(target.userId ? [target.userId] : [])])].sort();
  if (userIds.length) await tx.select().from(notificationUsers).where(inArray(notificationUsers.userId, userIds)).orderBy(notificationUsers.userId).for("update");
  await tx.delete(notificationDigestItems).where(target.searchId ? eq(notificationDigestItems.searchId,target.searchId) : eq(notificationDigestItems.userId,target.userId!));
  if (target.searchId) {
    await tx.delete(notificationWarningObservations).where(inArray(notificationWarningObservations.stepId,
      tx.select({id:steps.id}).from(steps).innerJoin(plans,eq(steps.planId,plans.id)).where(eq(plans.searchId,target.searchId))));
    await tx.delete(searchChanges).where(eq(searchChanges.searchId,target.searchId));
  } else {
    await tx.update(searchChanges).set({actorUserId:null}).where(eq(searchChanges.actorUserId,target.userId!));
  }
  await tx.delete(notificationOpportunities).where(target.searchId ? eq(notificationOpportunities.searchId, target.searchId) : eq(notificationOpportunities.userId, target.userId!));
  await tx.delete(notificationDeliveries).where(deliveryWhere);
  await tx.delete(notificationPreferences).where(target.searchId ? eq(notificationPreferences.searchId, target.searchId) : eq(notificationPreferences.userId, target.userId!));
  if (target.userId) await tx.delete(notificationUsers).where(eq(notificationUsers.userId, target.userId));
}
