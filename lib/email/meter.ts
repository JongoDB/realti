import { and, count, eq, gt, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { mailAttempts, mailSuppressions, mailWebhookReceipts, notificationRuntime, notificationDeliveries, searchChanges, notificationDigestItems } from "../db/schema";
import { logEvent } from "../log";
import type { DomainTx } from "../plans/commands";
import { activeRecipientHash, recipientHashes, mailHashKeyChecks, constantTimeEqual } from "./keys";
import { MailFailure, safeMailFailure } from "./failure";
import type { Mailer, MailKind, MailReceipt, OutboundMail } from "./mailer";

export const dayMs = 86_400_000;
export async function dispatchTransport(transport: Mailer, mail: OutboundMail) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([transport.send(mail), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MailFailure("timeout")), 10_000);
    })]);
  } catch (error) { throw safeMailFailure(error); }
  finally { if (timer) clearTimeout(timer); }
}
export async function databaseNow(tx: DomainTx) {
  const result = await tx.execute<{ now: Date }>(sql`select clock_timestamp() as now`);
  return new Date(result.rows[0].now);
}
export async function lockMailRuntime(tx: DomainTx) {
  await tx.insert(notificationRuntime).values({ id: 1 }).onConflictDoNothing();
  const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1)).for("update");
  return runtime;
}
// Caller owns the runtime lock. Pin first-seen versions, never overwrite them.
// Core writers remain available on mismatch while NOTIFY refuses handoff.
export async function checkMailHashKeys(tx: DomainTx) {
  const ring = mailHashKeyChecks();
  const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1));
  const stored = runtime.hashKeyChecks;
  const matches = !stored[ring.active] || constantTimeEqual(stored[ring.active], ring.checks[ring.active]);
  const merged = { ...ring.checks, ...stored };
  if (Object.keys(merged).length !== Object.keys(stored).length) await tx.update(notificationRuntime).set({ hashKeyChecks: merged }).where(eq(notificationRuntime.id, 1));
  if (!matches) logEvent({ event: "notification.failed", msg: "", reason: "mail_key_mismatch" });
  return matches;
}
export async function isSuppressed(tx: DomainTx, email: string) {
  const hashes = recipientHashes(email);
  const rows = await tx.select({ hash: mailSuppressions.recipientHash }).from(mailSuppressions)
    .where(or(...hashes.map(h => and(eq(mailSuppressions.hashKeyVersion, h.version), eq(mailSuppressions.recipientHash, h.hash))))).limit(1);
  return rows.length > 0;
}

// Caller holds the singleton runtime lock; commit this reservation before HTTP.
export async function reserveMailAttempt(tx: DomainTx, input: { to: string; kind: MailKind; userId?: string; envelopeId?: string }, now: Date) {
  const keysMatch = await checkMailHashKeys(tx);
  if (!keysMatch && (input.kind === "notification" || input.kind === "security_notice")) throw new MailFailure("budget");
  const hash = activeRecipientHash(input.to);
  if (await isSuppressed(tx, input.to)) throw new MailFailure("suppressed");
  const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1));
  if ((input.kind === "notification" || input.kind === "security_notice") && runtime.pauseReason && (!runtime.pausedUntil || runtime.pausedUntil > now)) throw new MailFailure("budget");
  const [totals] = await tx.select({
    daily: sql<number>`count(*) filter (where ${mailAttempts.reservedAt} > ${new Date(now.getTime() - dayMs)})`, monthly: count(),
  }).from(mailAttempts).where(gt(mailAttempts.reservedAt, new Date(now.getTime() - 31 * dayMs)));
  if (Number(totals.daily) >= 100 || Number(totals.monthly) >= 3000) throw new MailFailure("budget");
  if (input.kind === "notification" || input.kind === "security_notice") {
    const [previous] = input.envelopeId ? await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(eq(mailAttempts.envelopeId, input.envelopeId)).limit(1) : [];
    if (!previous) {
      const matchingRecipient = or(...recipientHashes(input.to).map(h => and(eq(mailAttempts.hashKeyVersion, h.version), eq(mailAttempts.recipientHash, h.hash))));
      // Retained attempts remain authoritative after erasure clears envelope/user
      // FKs. Null envelope IDs conservatively count each retained reservation.
      const unit = sql`coalesce(${mailAttempts.envelopeId}, ${mailAttempts.id})`;
      const [optional] = await tx.select({ monthly: sql<number>`count(distinct ${unit})`,
        daily: sql<number>`count(distinct ${unit}) filter (where ${mailAttempts.reservedAt} > ${new Date(now.getTime() - dayMs)})`,
        recipient: sql<number>`count(distinct ${unit}) filter (where ${mailAttempts.reservedAt} > ${new Date(now.getTime() - dayMs)} and ${matchingRecipient})`,
      }).from(mailAttempts).where(and(gt(mailAttempts.reservedAt, new Date(now.getTime() - 31 * dayMs)), or(eq(mailAttempts.kind, "notification"), eq(mailAttempts.kind, "security_notice"))));
      if (Number(optional.monthly) >= 1800 || Number(optional.daily) >= 60 || Number(optional.recipient) >= 6) throw new MailFailure("budget");
    }
  }
  const [attempt] = await tx.insert(mailAttempts).values({
    kind: input.kind, userId: input.userId, envelopeId: input.envelopeId,
    recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: now,
  }).returning();
  return attempt;
}

const negativeOutcomes = ["failed", "bounced", "complained", "suppressed"];
export async function finalizeMailAttempt(tx: DomainTx, id: string, result: void | MailReceipt, failure?: MailFailure, now?: Date) {
  const [attempt] = await tx.select().from(mailAttempts).where(eq(mailAttempts.id, id)).for("update");
  if (!attempt || negativeOutcomes.includes(attempt.outcome)) return;
  if (failure?.code === "configuration" && failure.source === "local") {
    // Configuration failed before HTTP. Release only the unused reservation;
    // uncertain timeouts and every actual provider attempt remain charged.
    await tx.delete(mailAttempts).where(and(eq(mailAttempts.id, id), eq(mailAttempts.outcome, "reserved")));
    return;
  }
  let outcome = failure ? (failure.uncertain ? "unknown" : "failed") : "accepted";
  const providerId = result?.providerId ?? attempt.providerId;
  if (providerId) {
    const receipts = await tx.select().from(mailWebhookReceipts).where(eq(mailWebhookReceipts.providerId, providerId));
    const negative = receipts.find(r => negativeOutcomes.includes(r.status));
    if (negative) outcome = negative.status;
    else if (receipts.some(r => r.status === "delivered")) outcome = "delivered";
  }
  await tx.update(mailAttempts).set({ outcome, providerId }).where(eq(mailAttempts.id, id));
  const quotaDays = failure?.code === "daily_quota" ? 1 : failure?.code === "monthly_quota" ? 31 : 0;
  const notifyFailure = (attempt.kind === "notification" || attempt.kind === "security_notice") && failure?.source === "provider" && ["configuration", "payload_mismatch"].includes(failure.code);
  if (failure && (quotaDays || notifyFailure)) {
    const failedAt = now ?? await databaseNow(tx);
    const pausedUntil = quotaDays ? new Date(failedAt.getTime() + quotaDays * dayMs) : null;
    const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1));
    // Keep an active pause unless a later quota reset extends it. In-flight
    // configuration errors preserve that reason/expiry; indefinite pauses
    // still require owner clearance.
    const activePause = runtime.pauseReason && (!runtime.pausedUntil || runtime.pausedUntil > failedAt);
    if (activePause && (!runtime.pausedUntil || !pausedUntil || runtime.pausedUntil >= pausedUntil)) return;
    await tx.update(notificationRuntime).set({ pauseReason: failure.code,
      pausedUntil,
    }).where(eq(notificationRuntime.id, 1));
  }
}

// Reserve outside magic links' existing limiter transaction and finalize after it.
// Caller rollback cannot erase an attempted reservation; no nested PGlite transaction.
export async function withMailReservation<T>(to: string, kind: MailKind, transport: Mailer, work: (send: Mailer["send"]) => Promise<T>) {
  await maintainMail();
  const attempt = await getDb().transaction(async tx => {
    await lockMailRuntime(tx);
    return reserveMailAttempt(tx, { to, kind }, await databaseNow(tx));
  });
  let invoked = false;
  let receipt: void | MailReceipt = undefined;
  let failure: MailFailure | undefined;
  try {
    return await work(async mail => {
      if (invoked || mail.to.trim().toLowerCase() !== to.trim().toLowerCase()) throw new MailFailure("schema");
      invoked = true;
      try { receipt = await dispatchTransport(transport, mail); return receipt; }
      catch (error) {
        failure = safeMailFailure(error);
        if (kind === "notification" || kind === "security_notice") logEvent({ event: failure.uncertain ? "notification.unknown" : "notification.failed", msg: "", reason: failure.code });
        throw failure;
      }
    });
  } finally {
    if (invoked) {
      await getDb().transaction(async tx => {
        await lockMailRuntime(tx);
        await finalizeMailAttempt(tx, attempt.id, receipt, failure);
      });
    } else {
      // No HTTP handed off: cancellation, never a failed/uncertain-attempt refund.
      await getDb().delete(mailAttempts).where(and(eq(mailAttempts.id, attempt.id), eq(mailAttempts.outcome, "reserved")));
    }
  }
}
export async function meteredSend(mail: OutboundMail, transport: Mailer) {
  if (mail.kind === "notification") throw new MailFailure("schema");
  return withMailReservation(mail.to, mail.kind ?? "magic_link", transport, send => send(mail));
}

// Activity supplies maintenance in 55a, without a scheduler. 55b's daily worker
// also calls this helper. Keep cleanup in a separate transaction before taking
// recipient locks; never carry maintenance locks into provider HTTP.
export async function maintainMail(now?: Date) {
  return getDb().transaction(async tx => {
    await lockMailRuntime(tx);
    return cleanupMail(tx, now ?? await databaseNow(tx));
  });
}
// Indexed, bounded pages; future worker invocations may drain further pages.
export async function cleanupMail(tx: DomainTx, now: Date) {
  const attempts = await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(lt(mailAttempts.reservedAt, new Date(now.getTime() - 31 * dayMs))).limit(100);
  if (attempts.length) await tx.delete(mailAttempts).where(inArray(mailAttempts.id, attempts.map(r => r.id)));
  const receipts = await tx.select({ id: mailWebhookReceipts.eventId }).from(mailWebhookReceipts).where(lt(mailWebhookReceipts.processedAt, new Date(now.getTime() - 90 * dayMs))).limit(100);
  if (receipts.length) await tx.delete(mailWebhookReceipts).where(inArray(mailWebhookReceipts.eventId, receipts.map(r => r.id)));
  const payloads = await tx.select({ id: notificationDeliveries.id }).from(notificationDeliveries).where(and(lt(notificationDeliveries.expiresAt, now), isNotNull(notificationDeliveries.counts))).limit(100);
  if (payloads.length) await tx.update(notificationDeliveries).set({ counts: null, fingerprint: null, senderFingerprint: null, recipientHash: null, hashKeyVersion: null, evaluatedAt: null,
    signingIssuedAt: null, signingKeyVersion: null }).where(inArray(notificationDeliveries.id, payloads.map(r => r.id)));
  // Four complete weekly windows plus the current Monday 11:45 UTC window.
  // Before Monday's boundary the previous window is still current.
  const windowStart = new Date(now);
  windowStart.setUTCHours(11,45,0,0);
  windowStart.setUTCDate(windowStart.getUTCDate() - (windowStart.getUTCDay() + 6) % 7);
  if (windowStart > now) windowStart.setUTCDate(windowStart.getUTCDate() - 7);
  const retainFrom = new Date(windowStart.getTime() - 28 * dayMs);
  const changes = await tx.select({ id: searchChanges.id }).from(searchChanges)
    .where(lt(searchChanges.occurredAt, retainFrom)).orderBy(searchChanges.occurredAt, searchChanges.id).limit(100);
  if (changes.length) await tx.delete(searchChanges).where(inArray(searchChanges.id,changes.map(row => row.id)));
  // Expired content loses its event time; the selection PK survives journal
  // cleanup, so uncertain or accepted consumption cannot become eligible again.
  const digestTimes = await tx.select({searchId:notificationDigestItems.searchId,userId:notificationDigestItems.userId,
    source:notificationDigestItems.source,eventId:notificationDigestItems.eventId}).from(notificationDigestItems)
    .innerJoin(notificationDeliveries,eq(notificationDigestItems.envelopeId,notificationDeliveries.id))
    .where(and(lt(notificationDeliveries.expiresAt,now),isNotNull(notificationDigestItems.occurredAt))).limit(100);
  if (digestTimes.length) await tx.update(notificationDigestItems).set({occurredAt:null}).where(or(...digestTimes.map(row => and(
    eq(notificationDigestItems.searchId,row.searchId),eq(notificationDigestItems.userId,row.userId),
    eq(notificationDigestItems.source,row.source),eq(notificationDigestItems.eventId,row.eventId)))));
  return { attempts: attempts.length, receipts: receipts.length, payloads: payloads.length };
}
