import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { mailAttempts, notificationDeliveries as deliveries, notificationDigestItems as digestItems, notificationOpportunities as opportunities, notificationPreferences as preferences, notificationRuntime as runtimeTable, user, type NotificationCounts, type NotificationDigestCounts } from "../db/schema";
import { uuidPattern } from "../deals/context";
import { mailOrigin } from "../email/config";
import { MailFailure, safeMailFailure } from "../email/failure";
import { activeRecipientHash, mailKeyring } from "../email/keys";
import { getMailTransport, type Mailer, type MailReceipt, type OutboundMail } from "../email/mailer";
import { databaseNow, dispatchTransport, finalizeMailAttempt, isSuppressed, lockMailRuntime, maintainMail, reserveMailAttempt, type MailRuntimeSubset } from "../email/meter";
import { logEvent } from "../log";
import { validDate, type DomainTx } from "../plans/commands";
import { accessEpochKey, lockNotificationUser, notificationAccess } from "./preferences";
import { renderEnvelope } from "./template";
import { captureBarrier } from "./capture";
import { releaseUnusedDigestItems, markDigestItemsAttempted, settleDigestItems } from "./digest-lifecycle";

type Opportunity = typeof opportunities.$inferSelect;
type Delivery = typeof deliveries.$inferSelect;
type DigestPrepared = import("./digest").DigestPrepared;
export type EnvelopeDependencies = {
  // 55b/56 supply authoritative eligibility and current safe digest counts. There
  // is deliberately no permissive default, HTTP endpoint, scan or scheduler.
  evaluate: (tx: DomainTx, opportunity: Opportunity) => Promise<{ fingerprint: string; digestCounts?: NotificationDigestCounts; earlierCounts?: NotificationDigestCounts; partial?: boolean } | null>;
  transport?: Mailer;
  now?: () => Date;
  random?: () => number;
  // A scheduling budget can defer a committed claim immediately before HTTP.
  // All existing callers omit this and retain the original admission behavior.
  canDispatch?: () => boolean;
  digestLifecycle?: boolean;
  continueDigestScan?: () => boolean;
};
export type NotificationRun = { token: string; generation: number };
type Draft = Omit<typeof opportunities.$inferInsert, "id" | "searchId" | "userId" | "state" | "attemptedAt" | "envelopeId">;
// Existing fixed reason marks suspension cancellation without changing consent.
const searchCancellationReason = "ineligible";
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const time = (tx: DomainTx, deps: EnvelopeDependencies) => deps.now ? Promise.resolve(deps.now()) : databaseNow(tx);
// Selection/configuration stay server-only. Shared domain cancellation helpers
// and ordinary CLI/Playwright fixtures must not eagerly import those modules.
async function configuredDigestFooter() { return (await import("./footer")).configuredDigestFooter(); }
const countSchema = z.strictObject({ homes: z.int().min(0), votes: z.int().min(0), comments: z.int().min(0), steps: z.int().min(0), dates: z.int().min(0), warnings: z.int().min(0) });

async function personalAuthorization(tx: DomainTx, searchId: string, userId: string) {
  if (!await searchAvailable(tx, searchId)) return null;
  const state = await lockNotificationUser(tx, userId);
  const [pref] = await tx.select().from(preferences).where(and(eq(preferences.searchId, searchId), eq(preferences.userId, userId)));
  const access = await notificationAccess(tx, userId, searchId);
  const [recipient] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (!pref || !access || !recipient || state.stopAll || accessEpochKey(pref.accessEpoch) !== accessEpochKey(access.epoch)) return null;
  return { state, pref, email: recipient.email };
}
async function evaluateGroup(tx: DomainTx, rows: Opportunity[], deps: EnvelopeDependencies, now: Date, pref: typeof preferences.$inferSelect) {
  const good: Opportunity[] = [];
  const counts: NotificationCounts = { threeDays: 0, tomorrow: 0, today: 0, coordinator: 0, warnings: 0 };
  const fingerprints: unknown[] = [];
  for (const row of rows) {
    if (row.expiresAt <= now || (row.cutoff && row.cutoff <= now) || (row.kind === "reminder" ? !pref.reminders : !pref.digest || !(await configuredDigestFooter()))) continue;
    const evaluation = await deps.evaluate(tx, row);
    if (!evaluation || evaluation.fingerprint !== row.fingerprint) continue;
    if (row.kind === "digest") {
      const parsed = countSchema.safeParse(evaluation.digestCounts);
      if (!parsed.success || !Object.values(parsed.data).some(n => n > 0)) continue;
      counts.digest = parsed.data;
      if (evaluation.earlierCounts) counts.digestEarlier = countSchema.parse(evaluation.earlierCounts);
      if (evaluation.partial !== undefined) counts.digestPartial = evaluation.partial;
    } else {
      if (row.lead === 3) counts.threeDays++; else if (row.lead === 1) counts.tomorrow++; else counts.today++;
      if (row.coordinator) counts.coordinator++; if (row.warning) counts.warnings++;
    }
    good.push(row);
    const parts: unknown[] = [row.id, row.fingerprint, row.dueOn, row.lead, row.zone, row.cutoff, row.expiresAt, row.coordinator, row.warning, evaluation.digestCounts];
    if (row.kind === "digest" && (evaluation.earlierCounts || evaluation.partial !== undefined)) parts.push(evaluation.earlierCounts, evaluation.partial);
    fingerprints.push(parts);
  }
  return { rows: good, counts, fingerprint: fingerprint(fingerprints) };
}

export async function queueDailyEnvelope(input: { searchId: string; userId: string; batchOn: string; opportunities: Draft[]; includeDigest?: boolean }, deps: EnvelopeDependencies) {
  if (!uuidPattern.test(input.searchId) || !validDate(input.batchOn) || (!input.opportunities.length && !input.includeDigest)) throw new MailFailure("schema");
  const wantsDigest = input.includeDigest && !!(await configuredDigestFooter());
  // Commit tracking separately: no user/Plan lock may span the full source scan,
  // and the established runtime -> user lock order remains unchanged below.
  if (wantsDigest) await (await import("./digest-access")).reconcileDigestAccess(input.userId, input.searchId, { continueScan: deps.continueDigestScan });
  return getDb().transaction(async tx => {
    if (input.includeDigest) {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      await captureBarrier(tx);
    }
    if (!await lockSearchFence(tx, input.userId, input.searchId)) return null;
    let prepared: DigestPrepared | null = null;
    if (wantsDigest) {
      const [candidatePref] = await tx.select().from(preferences).where(and(eq(preferences.searchId, input.searchId), eq(preferences.userId, input.userId)));
      if (candidatePref?.digest) {
        const digest = await import("./digest");
        prepared = await digest.prepareDigestSelection(tx, { preferenceId: candidatePref.id, batchOn: input.batchOn, now: await time(tx, deps),
          continueScan: deps.continueDigestScan, readOnlyBaseline: true, persistEmpty: false });
        if (prepared.kind === "ready") prepared = await digest.revalidatePreparedDigest(tx, prepared, await time(tx, deps), deps.continueDigestScan);
      }
    }
    await lockMailRuntime(tx);
    const auth = await personalAuthorization(tx, input.searchId, input.userId);
    if (!auth || await isSuppressed(tx, auth.email)) return null;
    const now = await time(tx, deps);
    const [existing] = await tx.select().from(deliveries).where(and(eq(deliveries.searchId, input.searchId), eq(deliveries.userId, input.userId), eq(deliveries.batchOn, input.batchOn)));
    if (existing?.firstAttemptAt || existing?.signingIssuedAt || (existing && !["pending", "skipped"].includes(existing.state))) return existing;
    if (prepared && (prepared.kind === "ready" || prepared.kind === "empty")
      && (prepared.preferenceId !== auth.pref.id || prepared.preferenceRevision !== auth.pref.revision || !auth.pref.digest)) prepared = null;
    if (prepared?.kind === "empty") await (await import("./digest")).closeEmptyDigestSelection(tx, prepared);
    // Explicit fallback seals only an unsigned digest. Ordinary 55a callers
    // omit this flag and retain their existing merge behavior.
    if (input.includeDigest === false && existing?.digest) await releaseUnusedDigestItems(tx, existing.id);
    const drafts = [...input.opportunities, ...(prepared?.kind === "ready" ? [prepared.opportunity] : [])];
    const selected: Opportunity[] = [];
    for (const draft of drafts) {
      if (!/^[a-f0-9]{64}$/.test(draft.fingerprint)) throw new MailFailure("schema");
      const values = { ...draft, searchId: input.searchId, userId: input.userId };
      await tx.insert(opportunities).values(values).onConflictDoNothing();
      let [row] = await tx.select().from(opportunities).where(and(eq(opportunities.searchId, input.searchId), eq(opportunities.userId, input.userId), draft.kind === "reminder" ? and(eq(opportunities.stepId, draft.stepId!), eq(opportunities.dueOn, draft.dueOn!), eq(opportunities.lead, draft.lead!)) : eq(opportunities.windowEnd, draft.windowEnd!)));
      if (row && !row.attemptedAt && row.expiresAt > now && (!row.cutoff || row.cutoff > now) && ["pending", "selected"].includes(row.state) && (!row.envelopeId || row.envelopeId === existing?.id || (prepared?.kind === "ready" && row.envelopeId === prepared.replacingEnvelopeId))) {
        // Zone/cutoff/revision changes refresh current evidence, never identity.
        // Attempted and expired tombstones cannot be reset by a later scan.
        [row] = await tx.update(opportunities).set(values).where(and(eq(opportunities.id, row.id), isNull(opportunities.attemptedAt))).returning();
        if (row) selected.push(row);
      }
    }
    const previouslySelected = existing ? await tx.select().from(opportunities).where(eq(opportunities.envelopeId, existing.id)).orderBy(opportunities.id) : [];
    const merged = [...new Map([...previouslySelected, ...selected].map(r => [r.id, r])).values()].sort((a, b) => a.id.localeCompare(b.id));
    const selectionDeps: EnvelopeDependencies = prepared?.kind === "ready" ? { ...deps, evaluate: async (inner, row) =>
      row.kind === "digest" && row.fingerprint === prepared.fingerprint
        ? { fingerprint: prepared.fingerprint, digestCounts: prepared.digestCounts, earlierCounts: prepared.earlierCounts, partial: prepared.partial }
        : deps.evaluate(inner, row) } : deps;
    const group = await evaluateGroup(tx, merged, selectionDeps, now, auth.pref);
    if (!group.rows.length) return null;
    const expiresAt = new Date(Math.min(...group.rows.map(o => Math.min(o.expiresAt.getTime(), o.cutoff?.getTime() ?? Infinity))));
    const values = { counts: group.counts, fingerprint: group.fingerprint, reminders: group.rows.some(o => o.kind === "reminder"), digest: group.rows.some(o => o.kind === "digest"), expiresAt, state: "pending", evaluatedAt: now, reason: null };
    const [envelope] = existing ? await tx.update(deliveries).set(values).where(eq(deliveries.id, existing.id)).returning() : await tx.insert(deliveries).values({ searchId: input.searchId, userId: input.userId, batchOn: input.batchOn, ...values }).returning();
    if (prepared?.kind === "ready" && group.rows.some(row => row.kind === "digest"))
      await (await import("./digest")).attachDigestSelection(tx, { prepared, envelopeId: envelope.id, continueScan: deps.continueDigestScan });
    await tx.update(opportunities).set({ envelopeId: envelope.id, state: "selected" }).where(inArray(opportunities.id, group.rows.map(o => o.id)));
    return envelope;
  });
}

/** One worker retry may shed a never-signed digest without rewriting a used
 * provider key. Normal claim recalculates reminder counts and reserves quota. */
export async function prepareReminderOnlyRetry(id: string, run: NotificationRun, deps: EnvelopeDependencies): Promise<boolean> {
  return getDb().transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    await captureBarrier(tx);
    const [scope] = await tx.select({ searchId: deliveries.searchId, userId: deliveries.userId }).from(deliveries).where(eq(deliveries.id, id));
    if (!scope || !await lockSearchFence(tx, scope.userId, scope.searchId)) return false;
    const runtime = await lockMailRuntime(tx), now = await time(tx, deps);
    if (!runOwns(runtime, run, now)) return false;
    const auth = await personalAuthorization(tx, scope.searchId, scope.userId);
    const [envelope] = await tx.select().from(deliveries).where(eq(deliveries.id, id)).for("update");
    if (!auth || !envelope || envelope.state !== "pending" || !envelope.reminders || !envelope.digest
      || envelope.firstAttemptAt || envelope.signingIssuedAt || envelope.attemptCount !== 0) return false;
    const [attempt] = await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(eq(mailAttempts.envelopeId, id)).limit(1);
    const [usedKey] = await tx.select({ eventId: digestItems.eventId }).from(digestItems)
      .where(and(eq(digestItems.envelopeId, id), isNotNull(digestItems.attemptedAt))).limit(1);
    if (attempt || usedKey) return false;
    await releaseUnusedDigestItems(tx, id);
    await tx.update(opportunities).set({ state: "skipped", envelopeId: null })
      .where(and(eq(opportunities.envelopeId, id), eq(opportunities.kind, "digest"), isNull(opportunities.attemptedAt)));
    return true;
  });
}

function senderConfiguration(runtime: Pick<typeof runtimeTable.$inferSelect, "senderOrigin" | "projectId">) {
  const origin = mailOrigin();
  if (process.env.NOTIFY_SEND_ENABLED !== "true" || process.env.VERCEL_ENV !== "production" || !runtime.projectId || process.env.VERCEL_PROJECT_ID !== runtime.projectId || runtime.senderOrigin !== origin || !process.env.RESEND_WEBHOOK_SECRET) return null;
  const fromRaw = process.env.EMAIL_FROM ?? "";
  const address = fromRaw.match(/<([^<>]+)>$/)?.[1] ?? fromRaw;
  if (!z.email().safeParse(address).success || !z.email().safeParse(process.env.EMAIL_REPLY_TO).success) return null;
  const from = `Realti <${address}>`; const replyTo = process.env.EMAIL_REPLY_TO!;
  const signing = mailKeyring("MAIL_UNSUBSCRIBE_KEY"); mailKeyring("MAIL_HASH_KEY");
  return { origin, from, replyTo, keyVersion: signing.active, fingerprint: fingerprint([origin, from, replyTo, null]) };
}
// Pure production-health projection. Preview reads shared runtime health and
// never calls this local gate. No transport is constructed or contacted here.
export function notificationSenderReady(runtime: Pick<typeof runtimeTable.$inferSelect, "senderOrigin" | "projectId">) {
  try { return !!process.env.AUTH_RESEND_KEY?.trim() && !!senderConfiguration(runtime); }
  catch { return false; }
}
function runOwns(runtime: MailRuntimeSubset, run: NotificationRun, now: Date) {
  return runtime.generation === run.generation && runtime.leaseToken === run.token && !!runtime.leaseExpiresAt && runtime.leaseExpiresAt > now;
}
export async function claimNotificationRun(deps: EnvelopeDependencies): Promise<NotificationRun | null> {
  return getDb().transaction(async tx => {
    if (deps.digestLifecycle) {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      await captureBarrier(tx);
    }
    const runtime = await lockMailRuntime(tx); const now = await time(tx, deps);
    if (!senderConfiguration(runtime) || (runtime.leaseExpiresAt && runtime.leaseExpiresAt > now)) return null;
    const token = crypto.randomUUID();
    await tx.update(runtimeTable).set({ leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 330_000), runStartedAt: now }).where(eq(runtimeTable.id, 1));
    logEvent({ event: "notification.run", msg: "", runId: token });
    return { token, generation: runtime.generation };
  });
}
async function skip(tx: DomainTx, envelope: Delivery, reason: string, now: Date, cancellation: { permanent?: boolean; noProviderAttempt?: boolean } = {}) {
  let state = "skipped";
  let resetUnusedFreeze = false;
  if (envelope.firstAttemptAt) {
    const attempts = await tx.select({ outcome: mailAttempts.outcome }).from(mailAttempts).where(eq(mailAttempts.envelopeId, envelope.id));
    resetUnusedFreeze = cancellation.noProviderAttempt === true && !attempts.length;
    state = resetUnusedFreeze ? "skipped"
      : envelope.state === "claimed" || !attempts.length || attempts.some(a => ["reserved", "unknown", "accepted", "delivered"].includes(a.outcome)) ? "unknown" : "failed";
  }
  await tx.update(deliveries).set({ state, reason, leaseToken: null, leaseExpiresAt: null,
    ...(cancellation.permanent ? { retryAt: null } : {}),
    // No provider attempt remains: a genuinely new key may reuse this day's
    // envelope. Cancelled keys stay tombstoned and detached below.
    ...(resetUnusedFreeze ? { firstAttemptAt: null, attemptCount: 0, retryAt: null,
      signingIssuedAt: null, signingKeyVersion: null, senderFingerprint: null,
      recipientHash: null, hashKeyVersion: null, preferenceRevision: null, userRevision: null,
      runtimeGeneration: null, providerId: null } : {}),
  }).where(eq(deliveries.id, envelope.id));
  const rows = await tx.select().from(opportunities).where(eq(opportunities.envelopeId, envelope.id)).orderBy(opportunities.id);
  for (const row of rows) {
    const expired = row.expiresAt <= now || (row.cutoff && row.cutoff <= now);
    const cancelled = cancellation.permanent && (!row.attemptedAt || (cancellation.noProviderAttempt && state === "skipped"));
    await tx.update(opportunities).set(cancelled ? { state: "skipped", envelopeId: null } : row.attemptedAt ? { state } : expired ? { state: "skipped" } : { state: "pending", envelopeId: null }).where(eq(opportunities.id, row.id));
  }
  if (envelope.digest) {
    await releaseUnusedDigestItems(tx, envelope.id);
    await settleDigestItems(tx, envelope.id, state, now);
  }
  logEvent({ event: state === "unknown" ? "notification.unknown" : state === "failed" ? "notification.failed" : "notification.skipped", msg: "", deliveryId: envelope.id, reason });
  return { state };
}
// Scheduling already holds actor/search locks that conflict with queue/claim
// admission. Keep root -> mail runtime -> delivery lock order; perform no HTTP.
export async function cancelQueuedSearchNotifications(tx: DomainTx, searchId: string): Promise<void> {
  await lockMailRuntime(tx);
  const now = await databaseNow(tx);
  const queued = await tx.select().from(deliveries)
    .where(and(eq(deliveries.searchId, searchId), inArray(deliveries.state, ["pending", "claimed"])))
    .orderBy(deliveries.id).for("update");
  for (const envelope of queued) {
    if (envelope.state === "claimed") {
      // This may already be in the provider. Retain its lease and reservation;
      // final admission/finalization decide whether HTTP happened and its outcome.
      await tx.update(deliveries).set({ reason: searchCancellationReason }).where(eq(deliveries.id, envelope.id));
    } else {
      await skip(tx, envelope, searchCancellationReason, now, { permanent: true });
    }
  }
  // Keep uniqueness tombstones, including opportunities without an envelope.
  // Detach cancelled keys so previouslySelected cannot merge them back on Undo.
  await tx.update(opportunities).set({ state: "skipped", envelopeId: null }).where(and(
    eq(opportunities.searchId, searchId), isNull(opportunities.attemptedAt), inArray(opportunities.state, ["pending", "selected"]),
  ));
}
type Claimed = { state: "claimed"; envelope: Delivery; attemptId: string; claimToken: string; mail: OutboundMail };
async function claimEnvelope(id: string, run: NotificationRun, deps: EnvelopeDependencies): Promise<Claimed | { state: string }> {
  return getDb().transaction(async tx => {
    if (deps.digestLifecycle) {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      await captureBarrier(tx);
    }
    const [scope] = await tx.select({ searchId: deliveries.searchId, userId: deliveries.userId }).from(deliveries).where(eq(deliveries.id, id));
    const available = scope ? await lockSearchFence(tx, scope.userId, scope.searchId) : false;
    const runtime = await lockMailRuntime(tx); const now = await time(tx, deps);
    const config = senderConfiguration(runtime);
    if (!config || !runOwns(runtime, run, now)) return { state: "pending" };
    const [initial] = await tx.select().from(deliveries).where(eq(deliveries.id, id));
    if (!initial) return { state: "skipped" };
    const auth = available ? await personalAuthorization(tx, initial.searchId, initial.userId) : null;
    const [envelope] = await tx.select().from(deliveries).where(eq(deliveries.id, id)).for("update");
    if (!envelope) return { state: "skipped" };
    const isFrozen = envelope.firstAttemptAt !== null || envelope.signingIssuedAt !== null;
    if (["accepted", "delivered", "failed", "unknown"].includes(envelope.state) || (envelope.state === "skipped" && isFrozen)) return { state: envelope.state };
    if (envelope.leaseExpiresAt && envelope.leaseExpiresAt > now) return { state: "pending" };
    if (envelope.reason === searchCancellationReason) return skip(tx, envelope, searchCancellationReason, now, { permanent: true });
    if (!auth) return skip(tx, envelope, "ineligible", now, { permanent: !available });
    if (await isSuppressed(tx, auth.email)) return skip(tx, envelope, "suppressed", now);
    if (envelope.expiresAt <= now) return skip(tx, envelope, "expired", now);
    if (envelope.firstAttemptAt && now.getTime() >= envelope.firstAttemptAt.getTime() + 23 * 3_600_000) {
      return skip(tx, envelope, "retry_window", now);
    }
    if (envelope.attemptCount >= 3) return skip(tx, envelope, "attempt_limit", now);
    if ((envelope.retryAt && envelope.retryAt > now) || (runtime.nextAttemptAt && runtime.nextAttemptAt > now) || (runtime.mailLeaseExpiresAt && runtime.mailLeaseExpiresAt > now)) return { state: "pending" };
    let selected = await tx.select().from(opportunities).where(eq(opportunities.envelopeId, id)).orderBy(opportunities.id);
    if (!isFrozen && deps.digestLifecycle && auth.pref.digest && (await configuredDigestFooter())) {
      for (const row of selected) if (row.kind === "digest")
        await (await import("./digest")).refreshUnattemptedDigest(tx, row, now, deps.continueDigestScan);
      selected = await tx.select().from(opportunities).where(eq(opportunities.envelopeId, id)).orderBy(opportunities.id);
    }
    if (!isFrozen && selected.length && selected.every(row => row.kind === "digest") && auth.pref.digest && !(await configuredDigestFooter()))
      return { state: "pending" };
    const group = await evaluateGroup(tx, selected, deps, now, auth.pref);
    if (!group.rows.length) return skip(tx, envelope, "ineligible", now);
    const hash = activeRecipientHash(auth.email);
    const senderFingerprint = group.rows.some(row => row.kind === "digest")
      ? fingerprint([config.origin, config.from, config.replyTo, await configuredDigestFooter()]) : config.fingerprint;
    if (isFrozen && (group.rows.length !== selected.length || group.fingerprint !== envelope.fingerprint || envelope.preferenceRevision !== auth.pref.revision || envelope.userRevision !== auth.state.revision || envelope.senderFingerprint !== senderFingerprint || envelope.recipientHash !== hash.hash || envelope.hashKeyVersion !== hash.version)) return skip(tx, envelope, "ineligible", now);
    if (!isFrozen && selected.some(row => row.kind === "digest") && !group.rows.some(row => row.kind === "digest"))
      await releaseUnusedDigestItems(tx, id);
    const attempt = await reserveMailAttempt(tx, { to: auth.email, kind: "notification", userId: envelope.userId, envelopeId: id }, now);
    const claimToken = crypto.randomUUID();
    const first = envelope.firstAttemptAt ?? now;
    const values = { state: "claimed", attemptCount: envelope.attemptCount + 1, firstAttemptAt: first,
      signingIssuedAt: envelope.signingIssuedAt ?? now, signingKeyVersion: envelope.signingKeyVersion ?? config.keyVersion,
      senderFingerprint, recipientHash: hash.hash, hashKeyVersion: hash.version,
      counts: isFrozen ? envelope.counts : group.counts, fingerprint: group.fingerprint,
      reminders: group.rows.some(o => o.kind === "reminder"), digest: group.rows.some(o => o.kind === "digest"),
      preferenceRevision: auth.pref.revision, userRevision: auth.state.revision, leaseToken: claimToken, leaseExpiresAt: new Date(now.getTime() + 330_000), runtimeGeneration: run.generation };
    const [frozen] = await tx.update(deliveries).set(values).where(eq(deliveries.id, id)).returning();
    for (const row of selected) await tx.update(opportunities).set(group.rows.some(o => o.id === row.id) ? { attemptedAt: row.attemptedAt ?? now } : { envelopeId: null, state: row.expiresAt <= now || (deps.digestLifecycle && row.kind === "digest") ? "skipped" : "pending" }).where(eq(opportunities.id, row.id));
    await tx.update(runtimeTable).set({ nextAttemptAt: new Date(now.getTime() + 1000), mailLeaseToken: claimToken, mailLeaseExpiresAt: frozen.leaseExpiresAt }).where(eq(runtimeTable.id, 1));
    const digest = group.rows.find(o => o.kind === "digest");
    const template = renderEnvelope({ id, searchId: frozen.searchId, preferenceId: auth.pref.id, batchOn: frozen.batchOn,
      evaluatedAt: frozen.evaluatedAt!, issuedAt: frozen.signingIssuedAt!, keyVersion: frozen.signingKeyVersion!, counts: frozen.counts!, reminders: frozen.reminders, digest: frozen.digest,
      windowStart: digest?.windowStart, windowEnd: digest?.windowEnd, origin: config.origin, postalAddress: frozen.digest ? (await configuredDigestFooter()) ?? undefined : undefined });
    logEvent({ event: "notification.claim", msg: "", deliveryId: id, runId: run.token, count: group.rows.length });
    return { state: "claimed", envelope: frozen, attemptId: attempt.id, claimToken, mail: { ...template, to: auth.email, from: config.from, replyTo: config.replyTo, kind: "notification" } };
  });
}

/** This invocation did not hand off HTTP. An admission SQL/commit failure
 * must never turn its unused reservation into an uncertain provider attempt. */
async function deferUnusedAdmission(claim: Claimed) {
  return getDb().transaction(async tx => {
    await tx.execute(sql`set local statement_timeout='5s'`);
    const runtime = await lockMailRuntime(tx);
    const removed = await tx.delete(mailAttempts).where(and(eq(mailAttempts.id, claim.attemptId), eq(mailAttempts.outcome, "reserved"))).returning({ id: mailAttempts.id });
    const [envelope] = await tx.select().from(deliveries).where(eq(deliveries.id, claim.envelope.id)).for("update");
    if (runtime.mailLeaseToken === claim.claimToken) await tx.update(runtimeTable).set({ mailLeaseToken: null, mailLeaseExpiresAt: null }).where(eq(runtimeTable.id, 1));
    if (!envelope || envelope.leaseToken !== claim.claimToken) return "stale";
    const [prior] = await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(eq(mailAttempts.envelopeId, envelope.id)).limit(1);
    const unused = removed.length > 0 && !prior && !envelope.providerId;
    const state = envelope.state === "claimed" ? "pending" : envelope.state;
    await tx.update(deliveries).set({ state, leaseToken: null, leaseExpiresAt: null,
      attemptCount: Math.max(0, envelope.attemptCount - removed.length),
      ...(unused && state === "pending" ? { firstAttemptAt: null, attemptCount: 0, retryAt: null } : {}),
    }).where(eq(deliveries.id, envelope.id));
    if (unused && state === "pending") {
      await tx.update(opportunities).set({ attemptedAt: null }).where(eq(opportunities.envelopeId, envelope.id));
      if (envelope.digest) await tx.update(digestItems).set({ outcome: "selected", attemptedAt: null }).where(eq(digestItems.envelopeId, envelope.id));
    }
    // Keep signing inputs and payload frozen under this same idempotency key.
    return state;
  });
}

export async function dispatchEnvelope(id: string, run: NotificationRun, deps: EnvelopeDependencies): Promise<string> {
  await maintainMail(deps.now?.());
  let claim: Awaited<ReturnType<typeof claimEnvelope>>;
  try { claim = await claimEnvelope(id, run, deps); }
  catch (error) { if (error instanceof MailFailure && error.code === "budget") return "pending"; throw error; }
  if (!("mail" in claim)) return claim.state;
  let receipt: void | MailReceipt = undefined; let failure: MailFailure | undefined;
  let transport: Mailer | undefined;
  try { transport = deps.transport ?? getMailTransport(); }
  catch (error) { failure = safeMailFailure(error); }
  if (transport) {
    let admission: string;
    try {
      admission = await getDb().transaction(async tx => {
      if (deps.digestLifecycle) {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      await captureBarrier(tx);
    }
      const available = await lockSearchFence(tx, claim.envelope.userId, claim.envelope.searchId);
      const runtime = await lockMailRuntime(tx); const now = await time(tx, deps);
      const [envelope] = await tx.select().from(deliveries).where(eq(deliveries.id, id)).for("update");
      const canDispatch = deps.canDispatch?.() ?? true;
      if (available && envelope && runOwns(runtime, run, now) && runtime.mailLeaseToken === claim.claimToken
        && envelope.state === "claimed" && envelope.reason !== searchCancellationReason
        && envelope.leaseToken === claim.claimToken && envelope.runtimeGeneration === run.generation
        && envelope.leaseExpiresAt && envelope.leaseExpiresAt > now && canDispatch) {
        if (envelope.digest) await markDigestItemsAttempted(tx, id, now);
        return "admitted";
      }
      // This invocation has not handed off HTTP. Release only its still-unused
      // reservation, never a prior or uncertain provider attempt.
      const released = await tx.delete(mailAttempts).where(and(eq(mailAttempts.id, claim.attemptId), eq(mailAttempts.outcome, "reserved"))).returning({ id: mailAttempts.id });
      if (envelope?.leaseToken !== claim.claimToken || envelope.state !== "claimed") return "stale";
      if (runtime.mailLeaseToken === claim.claimToken) await tx.update(runtimeTable).set({ mailLeaseToken: null, mailLeaseExpiresAt: null }).where(eq(runtimeTable.id, 1));
      if (!available || envelope.reason === searchCancellationReason) {
        return (await skip(tx, envelope, searchCancellationReason, now, { permanent: true, noProviderAttempt: true })).state;
      }
      // Losing the run or lease defers this envelope; it does not cancel its
      // opportunity keys. Retain frozen retries whenever an attempt remains.
      const attempts = await tx.select({ id: mailAttempts.id }).from(mailAttempts).where(eq(mailAttempts.envelopeId, id)).limit(1);
      const resetUnusedFreeze = released.length > 0 && !attempts.length;
      await tx.update(deliveries).set({ state: "pending", leaseToken: null, leaseExpiresAt: null,
        attemptCount: envelope.attemptCount - released.length,
        ...(resetUnusedFreeze ? { firstAttemptAt: null, attemptCount: 0, retryAt: null,
          // Budget deferral made no HTTP attempt, but its signed payload/key
          // stays frozen. A later claim may authorize that exact payload only.
          ...(canDispatch ? {
          signingIssuedAt: null, signingKeyVersion: null, senderFingerprint: null,
          recipientHash: null, hashKeyVersion: null, preferenceRevision: null, userRevision: null,
          runtimeGeneration: null, providerId: null } : {}) } : {}),
      }).where(eq(deliveries.id, id));
      if (resetUnusedFreeze) await tx.update(opportunities).set({ attemptedAt: null }).where(eq(opportunities.envelopeId, id));
      return "pending";
    });
    } catch {
      return deferUnusedAdmission(claim);
    }
    if (admission !== "admitted") return admission;
    try { receipt = await dispatchTransport(transport, claim.mail); }
    catch (error) { failure = safeMailFailure(error); }
  }
  return getDb().transaction(async tx => {
    const runtime = await lockMailRuntime(tx); const now = await time(tx, deps);
    await finalizeMailAttempt(tx, claim.attemptId, receipt, failure, now);
    await lockNotificationUser(tx, claim.envelope.userId);
    const [envelope] = await tx.select().from(deliveries).where(eq(deliveries.id, id)).for("update");
    if (!envelope || !runOwns(runtime, run, now) || envelope.leaseToken !== claim.claimToken || envelope.runtimeGeneration !== run.generation || !envelope.leaseExpiresAt || envelope.leaseExpiresAt <= now) return "stale";
    const [attempt] = await tx.select().from(mailAttempts).where(eq(mailAttempts.id, claim.attemptId));
    const outcome = attempt?.outcome;
    const cancelled = envelope.reason === searchCancellationReason;
    let state = outcome === "delivered" ? "delivered" : outcome && ["failed", "bounced", "complained", "suppressed"].includes(outcome) && !failure ? "failed" : "accepted";
    let retryAt: Date | null = null;
    if (failure) {
      const delay = Math.max(failure.retryAfterMs ?? 0, (envelope.attemptCount === 1 ? 1000 : 3000) + Math.floor((deps.random ?? Math.random)() * 1000));
      const deferred = new Date(now.getTime() + delay);
      const retryable = failure.retryable || ["daily_quota", "monthly_quota"].includes(failure.code) || (failure.code === "configuration" && failure.source === "provider");
      state = retryable && envelope.attemptCount < 3 && deferred < envelope.expiresAt && deferred.getTime() < envelope.firstAttemptAt!.getTime() + 23 * 3_600_000 ? "pending" : failure.uncertain ? "unknown" : "failed";
      if (cancelled) state = failure.uncertain ? "unknown" : "failed";
      retryAt = state === "pending" ? deferred : null;
    }
    await tx.update(deliveries).set({ state, providerId: receipt?.providerId ?? envelope.providerId, reason: cancelled && failure ? searchCancellationReason : failure?.code ?? (state === "failed" ? "failed" : null), retryAt,
      leaseToken: null, leaseExpiresAt: null }).where(eq(deliveries.id, id));
    if (state !== "pending") await tx.update(opportunities).set({ state }).where(eq(opportunities.envelopeId, id));
    if (envelope.digest) await settleDigestItems(tx, id, state, now);
    if (runtime.mailLeaseToken === claim.claimToken) await tx.update(runtimeTable).set({ mailLeaseToken: null, mailLeaseExpiresAt: null, nextAttemptAt: new Date(Math.max(runtime.nextAttemptAt?.getTime() ?? 0, now.getTime() + Math.max(1000, failure?.retryAfterMs ?? receipt?.retryAfterMs ?? 0))) }).where(eq(runtimeTable.id, 1));
    const event = state === "accepted" || state === "delivered" ? "notification.accepted" : state === "unknown" ? "notification.unknown" : "notification.failed";
    logEvent({ event, msg: "", deliveryId: id, reason: failure?.code });
    return state;
  });
}
