import { and, eq, isNull, sql } from "drizzle-orm";
import { mailAttempts, notificationDeliveries, notificationDigestItems as items, notificationOpportunities as opportunities } from "../db/schema";
import { databaseNow } from "../email/meter";
import type { DomainTx } from "../plans/commands";
import type { DbTimestamp } from "./digest-window";

// Transport-independent selection bookkeeping. No capture, authorization,
// environment or server-component dependency belongs on this import path.
const iso = (at: Date | DbTimestamp) => at instanceof Date ? at.toISOString() : at;

/** Cancellation only: budget deferral deliberately does not call this helper. */
export async function releaseUnusedDigestItems(tx: DomainTx, envelopeId: string): Promise<number> {
  const released = await tx.delete(items).where(and(eq(items.envelopeId, envelopeId), isNull(items.attemptedAt))).returning({ opportunityId: items.opportunityId });
  for (const id of new Set(released.map(row => row.opportunityId)))
    await tx.update(opportunities).set({ state: "skipped", envelopeId: null }).where(and(eq(opportunities.id, id), isNull(opportunities.attemptedAt)));
  return released.length;
}
/** Called in the final-admission transaction, immediately before possible HTTP. */
export async function markDigestItemsAttempted(tx: DomainTx, envelopeId: string, at: Date | DbTimestamp) {
  await tx.update(items).set({ attemptedAt: new Date(iso(at)), outcome: "attempted" }).where(and(eq(items.envelopeId, envelopeId), isNull(items.attemptedAt)));
}
export async function settleDigestItems(tx: DomainTx, envelopeId: string, state: string, at?: Date | DbTimestamp) {
  const now = at ? new Date(iso(at)) : await databaseNow(tx);
  const [envelope] = await tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, envelopeId));
  const [attempt] = await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(eq(mailAttempts.envelopeId, envelopeId)).limit(1);
  // A recent failed send with its unused reservation canceled proves no HTTP;
  // absence after retention, or an accepted/unknown handoff, proves nothing.
  if (!attempt && state === "failed" && envelope?.firstAttemptAt && !envelope.providerId
    && now.getTime() < envelope.firstAttemptAt.getTime() + 23 * 3600000) {
    const deleted = await tx.delete(items).where(eq(items.envelopeId, envelopeId)).returning({ opportunityId: items.opportunityId });
    for (const id of new Set(deleted.map(row => row.opportunityId))) await tx.update(opportunities).set({ state: "skipped", envelopeId: null }).where(eq(opportunities.id, id));
    return;
  }
  if (["accepted", "delivered", "failed", "unknown"].includes(state)) await tx.update(items).set({ outcome: state,
    attemptedAt: sql`coalesce(${items.attemptedAt},${now})` }).where(eq(items.envelopeId, envelopeId));
}
