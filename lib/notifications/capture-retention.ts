import "server-only";
import { and, asc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "../db/client";
import { notificationDeliveries, notificationDigestItems, searchChanges } from "../db/schema";

export type CaptureCleanupResult = { changes: number; itemTimes: number; complete: boolean };

// Four complete weekly windows plus the current Monday 11:45 UTC window.
function journalCutoff(now: Date) {
  const start = new Date(now);
  start.setUTCHours(11, 45, 0, 0);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (start > now) start.setUTCDate(start.getUTCDate() - 7);
  return new Date(start.getTime() - 28 * 86_400_000);
}

/** One bounded page per category; the daily capture caller loops within its
 * own budget. Progress commits between calls, independent of all mail gates. */
export async function cleanupCaptureBatch(options: {
  db?: AppDatabase;
  now?: Date;
  continueScan?: () => boolean;
  limit?: number;
} = {}): Promise<CaptureCleanupResult> {
  const result: CaptureCleanupResult = { changes: 0, itemTimes: 0, complete: false };
  const continuing = options.continueScan ?? (() => true);
  if (!continuing()) return result;
  const limit = options.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("invalid_capture_cleanup_limit");
  if (options.now && !Number.isFinite(options.now.getTime())) throw new Error("invalid_capture_cleanup_time");
  return (options.db ?? getDb()).transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    if (!continuing()) return result;
    const now = options.now ?? new Date((await tx.execute<{ now: Date }>(sql`select clock_timestamp() as now`)).rows[0].now);
    const changes = await tx.select({ id: searchChanges.id }).from(searchChanges)
      .where(lt(searchChanges.occurredAt, journalCutoff(now)))
      .orderBy(searchChanges.occurredAt, searchChanges.id).limit(limit + 1);
    if (!continuing()) return result;
    const changeIds = changes.slice(0, limit).map(row => row.id);
    if (changeIds.length) {
      const removed = await tx.delete(searchChanges).where(inArray(searchChanges.id, changeIds)).returning({ id: searchChanges.id });
      result.changes = removed.length;
    }
    if (!continuing()) return result;
    // The journal event has deliberately no selection FK. Retain consumed keys
    // and outcomes permanently for the owning scope, clearing expired time only.
    const times = await tx.select({ searchId: notificationDigestItems.searchId, userId: notificationDigestItems.userId,
      source: notificationDigestItems.source, eventId: notificationDigestItems.eventId }).from(notificationDigestItems)
      .innerJoin(notificationDeliveries, eq(notificationDigestItems.envelopeId, notificationDeliveries.id))
      .where(and(lt(notificationDeliveries.expiresAt, now), isNotNull(notificationDigestItems.occurredAt)))
      .orderBy(asc(notificationDigestItems.searchId), asc(notificationDigestItems.userId), asc(notificationDigestItems.source), asc(notificationDigestItems.eventId))
      .limit(limit + 1);
    if (!continuing()) return result;
    const page = times.slice(0, limit);
    if (page.length) {
      const cleared = await tx.update(notificationDigestItems).set({ occurredAt: null }).where(or(...page.map(row => and(
        eq(notificationDigestItems.searchId, row.searchId), eq(notificationDigestItems.userId, row.userId),
        eq(notificationDigestItems.source, row.source), eq(notificationDigestItems.eventId, row.eventId), isNotNull(notificationDigestItems.occurredAt),
      )))).returning({ eventId: notificationDigestItems.eventId });
      result.itemTimes = cleared.length;
    }
    result.complete = changes.length <= limit && times.length <= limit;
    return result;
  });
}
