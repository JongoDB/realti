import "server-only";
import { and, asc, eq, isNotNull, lt, not, notInArray, or, sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "../db/client";
import { notificationDeliveries, notificationDigestItems, searchChanges } from "../db/schema";
import { logEvent } from "../log";
import type { DomainTx } from "../plans/commands";

type ItemTimeKey = Pick<typeof notificationDigestItems.$inferSelect, "searchId" | "userId" | "source" | "eventId">;
// Internal retry identities only. Never serialize these through Cron or logs.
export type CaptureCleanupFailure = { kind: "change"; id: string } | ({ kind: "itemTime" } & ItemTimeKey);
export type CaptureCleanupResult = { changes: number; itemTimes: number; complete: boolean; failures?: CaptureCleanupFailure[] };

// Four complete weekly windows plus the current Monday 11:45 UTC window.
function journalCutoff(now: Date) {
  const start = new Date(now);
  start.setUTCHours(11, 45, 0, 0);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (start > now) start.setUTCDate(start.getUTCDate() - 7);
  return new Date(start.getTime() - 28 * 86_400_000);
}
function itemWhere(key: ItemTimeKey) {
  return and(eq(notificationDigestItems.searchId, key.searchId), eq(notificationDigestItems.userId, key.userId),
    eq(notificationDigestItems.source, key.source), eq(notificationDigestItems.eventId, key.eventId));
}
async function boundedTransaction<T>(db: AppDatabase, work: (tx: DomainTx) => Promise<T>) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    return work(tx);
  });
}

/** One bounded page per category. Each row commits independently so failed rows
 * cannot undo healthy cleanup. The caller excludes returned failures only for
 * its current invocation; unchanged rows remain due for the next invocation. */
export async function cleanupCaptureBatch(options: {
  db?: AppDatabase;
  now?: Date;
  continueScan?: () => boolean;
  limit?: number;
  excludeFailures?: readonly CaptureCleanupFailure[];
} = {}): Promise<CaptureCleanupResult> {
  const result: CaptureCleanupResult = { changes: 0, itemTimes: 0, complete: false };
  const continuing = options.continueScan ?? (() => true);
  if (!continuing()) return result;
  const limit = options.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("invalid_capture_cleanup_limit");
  if (options.now && !Number.isFinite(options.now.getTime())) throw new Error("invalid_capture_cleanup_time");
  const db = options.db ?? getDb();
  const exclusions = options.excludeFailures ?? [];
  const excludedChanges = exclusions.filter((key): key is Extract<CaptureCleanupFailure, { kind: "change" }> => key.kind === "change").map(key => key.id);
  const excludedTimes = exclusions.filter((key): key is Extract<CaptureCleanupFailure, { kind: "itemTime" }> => key.kind === "itemTime");
  const failed = async (key: CaptureCleanupFailure) => {
    (result.failures ??= []).push(key);
    // Do not pass exceptions, row identities, SQL or private metadata to logs.
    await logEvent({ event: "notification.failed", msg: "", code: "unknown" });
  };
  const page = await boundedTransaction(db, async tx => {
    if (!continuing()) return null;
    const now = options.now ?? new Date((await tx.execute<{ now: Date }>(sql`select clock_timestamp() as now`)).rows[0].now);
    const cutoff = journalCutoff(now);
    const changes = await tx.select({ id: searchChanges.id }).from(searchChanges)
      .where(and(lt(searchChanges.occurredAt, cutoff), excludedChanges.length ? notInArray(searchChanges.id, excludedChanges) : undefined))
      .orderBy(searchChanges.occurredAt, searchChanges.id).limit(limit + 1);
    return { now, cutoff, changes };
  });
  if (!page || !continuing()) return result;
  for (const row of page.changes.slice(0, limit)) {
    if (!continuing()) return result;
    try {
      const removed = await boundedTransaction(db, async tx => {
        if (!continuing()) return null;
        return tx.delete(searchChanges).where(and(eq(searchChanges.id, row.id), lt(searchChanges.occurredAt, page.cutoff))).returning({ id: searchChanges.id });
      });
      if (removed === null) return result;
      result.changes += removed.length;
    } catch { await failed({ kind: "change", id: row.id }); }
  }
  if (!continuing()) return result;
  // The journal event deliberately has no selection FK. Retain consumed keys
  // and outcomes permanently for the owning scope, clearing expired time only.
  const times = await boundedTransaction(db, async tx => {
    if (!continuing()) return null;
    return tx.select({ searchId: notificationDigestItems.searchId, userId: notificationDigestItems.userId,
      source: notificationDigestItems.source, eventId: notificationDigestItems.eventId }).from(notificationDigestItems)
      .innerJoin(notificationDeliveries, eq(notificationDigestItems.envelopeId, notificationDeliveries.id))
      .where(and(lt(notificationDeliveries.expiresAt, page.now), isNotNull(notificationDigestItems.occurredAt),
        excludedTimes.length ? not(or(...excludedTimes.map(itemWhere))!) : undefined))
      .orderBy(asc(notificationDigestItems.searchId), asc(notificationDigestItems.userId), asc(notificationDigestItems.source), asc(notificationDigestItems.eventId))
      .limit(limit + 1);
  });
  if (!times || !continuing()) return result;
  for (const row of times.slice(0, limit)) {
    if (!continuing()) return result;
    try {
      const cleared = await boundedTransaction(db, async tx => {
        if (!continuing()) return null;
        return tx.update(notificationDigestItems).set({ occurredAt: null }).where(and(itemWhere(row), isNotNull(notificationDigestItems.occurredAt)))
          .returning({ eventId: notificationDigestItems.eventId });
      });
      if (cleared === null) return result;
      result.itemTimes += cleared.length;
    } catch { await failed({ kind: "itemTime", ...row }); }
  }
  result.complete = page.changes.length <= limit && times.length <= limit && !result.failures?.length && !exclusions.length;
  return result;
}
