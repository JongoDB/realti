import { and, eq, gt, gte, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { notificationDeliveries as deliveries, notificationOpportunities as opportunities, notificationPreferences as preferences, notificationRuntime as runtimeTable } from "../db/schema";
import { mailOrigin } from "../email/config";
import { mailKeyring } from "../email/keys";
import type { Mailer } from "../email/mailer";
import { databaseNow, lockMailRuntime, type MailRuntimeSubset } from "../email/meter";
import type { DomainTx } from "../plans/commands";
import { logEvent } from "../log";
import { claimNotificationRun, dispatchEnvelope, prepareReminderOnlyRetry, queueDailyEnvelope, type EnvelopeDependencies } from "./envelopes";
import { evaluateReminder, readReminderGroup, ReminderScanInterrupted } from "./reminders";
import { evaluateDigest, DigestScanInterrupted } from "./digest";
import { DigestAccessInterrupted } from "./digest-access";
import { notificationScanRange, notificationScanStart, SCAN_COMPLETE, SCAN_WRAP } from "./scan-order";

export type NotificationWorkerDependencies = {
  transport?: Mailer;
  now?: () => Date;
  /** Monotonic milliseconds; independent of the authorization/database clock. */
  elapsed?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
  random?: () => number;
};
export type NotificationWorkerResult = {
  code: "ok" | "disabled" | "busy" | "deferred" | "stale" | "too_early";
  groups: number;
  firstAttempts: number;
  attempts: number;
  accepted: number;
};

const budget = 240_000;
const providerBound = 10_000;
const dispatchMargin = providerBound + 5_000;
const discoveryReserve = 60_000;
const pageSize = 100;
const firstAttemptLimit = 60;
const enabled = () => process.env.VERCEL_ENV === "production" && process.env.NOTIFY_SEND_ENABLED === "true";
const pendingStates = ["pending", "claimed"];
const previousFrozen = (day: string) => and(lt(deliveries.batchOn, day), or(isNotNull(deliveries.firstAttemptAt), isNotNull(deliveries.signingIssuedAt)));
const scanInterrupted = (error: unknown) => error instanceof ReminderScanInterrupted || error instanceof DigestScanInterrupted || error instanceof DigestAccessInterrupted;

/** Only a Cron/owner invocation calls this; never schedules its own continuation. */
export async function runNotificationWorker(deps: NotificationWorkerDependencies = {}): Promise<NotificationWorkerResult> {
  const result: NotificationWorkerResult = { code: "disabled", groups: 0, firstAttempts: 0, attempts: 0, accepted: 0 };
  if (!enabled()) return result;
  // These pure foundation parsers can fail closed without hiding SQL failures.
  try { mailOrigin(); mailKeyring("MAIL_HASH_KEY"); mailKeyring("MAIL_UNSUBSCRIBE_KEY"); }
  catch { return result; }
  const elapsed = deps.elapsed ?? (() => performance.now());
  const started = elapsed();
  const remaining = () => budget - (elapsed() - started);
  const moment = (tx: DomainTx) => deps.now ? Promise.resolve(deps.now()) : databaseNow(tx);
  const earlyWithoutWork = await getDb().transaction(async tx => {
    const now = await moment(tx);
    if (now.getUTCHours() >= 10) return false;
    const [frozen] = await tx.select({ id: deliveries.id }).from(deliveries)
      .where(and(inArray(deliveries.state, pendingStates), previousFrozen(now.toISOString().slice(0, 10)))).limit(1);
    return !frozen;
  });
  if (earlyWithoutWork) return { ...result, code: "too_early" };
  let dispatching = false;
  const canDispatch = () => remaining() > dispatchMargin && enabled();
  const canDiscover = () => remaining() > discoveryReserve && enabled();
  const canEvaluate = () => dispatching ? canDispatch() : canDiscover();
  const foundation: EnvelopeDependencies = {
    transport: deps.transport, now: deps.now, random: deps.random, canDispatch, digestLifecycle: true, continueDigestScan: canEvaluate,
    evaluate: async (tx, opportunity) => {
      if (!canEvaluate()) throw new ReminderScanInterrupted();
      const evaluation = opportunity.kind === "digest"
        ? await evaluateDigest(tx, opportunity, await moment(tx), canEvaluate)
        : await evaluateReminder(tx, opportunity, await moment(tx));
      if (!canEvaluate()) throw new ReminderScanInterrupted();
      return evaluation;
    },
  };
  // The foundation owns all sender configuration validation and the 330-second
  // DB-clock lease. Missing configuration cannot fall back to another sender.
  const run = await claimNotificationRun(foundation);
  if (!run) return { ...result, code: "busy" };
  const ownedRun = run;
  let batchOn: string | undefined;
  let frozenOnly = false;
  let completed = false;
  let workFailed = false;
  const owns = (runtime: MailRuntimeSubset, now: Date) =>
    runtime.generation === ownedRun.generation && runtime.leaseToken === ownedRun.token &&
    !!runtime.leaseExpiresAt && runtime.leaseExpiresAt > now;

  // Every checkpoint/finish is serialized with sender selection and checked
  // against token, generation, DB time and the invocation's UTC batch date.
  async function checkpoint(cursor: string | null, finish = false) {
    return getDb().transaction(async tx => {
      const runtime = await lockMailRuntime(tx); const now = await moment(tx);
      if (!owns(runtime, now) || (batchOn && now.toISOString().slice(0, 10) !== batchOn)) return false;
      await tx.update(runtimeTable).set(finish
        ? { leaseToken: null, leaseExpiresAt: null, ...(completed ? { lastSuccessAt: now } : {}) }
        : { cursor, batchOn }).where(and(eq(runtimeTable.id, 1), eq(runtimeTable.leaseToken, ownedRun.token), eq(runtimeTable.generation, ownedRun.generation)));
      return true;
    });
  }

  result.code = "deferred";
  try {
    const initial = await getDb().transaction(async tx => {
      const runtime = await lockMailRuntime(tx); const now = await moment(tx);
      if (!owns(runtime, now)) return null;
      batchOn = now.toISOString().slice(0, 10);
      // The invocation date fences this lease even when persisted discovery
      // still belongs to yesterday. Early retries must not claim today's slot.
      frozenOnly = now.getUTCHours() < 10;
      if (frozenOnly) return { cursor: runtime.cursor };
      const cursor = runtime.batchOn === batchOn ? runtime.cursor : null;
      await tx.update(runtimeTable).set({ batchOn, cursor }).where(eq(runtimeTable.id, 1));
      return { cursor };
    });
    if (!initial) { result.code = "stale"; return result; }
    let cursor = initial.cursor;
    let discoveryComplete = !frozenOnly && cursor === SCAN_COMPLETE;
    const scanStart = frozenOnly ? null : notificationScanStart(batchOn!);
    const failedGroups = new Set<string>();
    async function discoverGroup(preferenceId: string, includeDigest: boolean) {
      const group = await getDb().transaction(async tx => {
        const [runtime] = await tx.select().from(runtimeTable).where(eq(runtimeTable.id, 1));
        const now = await moment(tx);
        if (!runtime || !owns(runtime, now) || now.toISOString().slice(0, 10) !== batchOn) return { stale: true as const };
        const [current] = await tx.select({ searchId: preferences.searchId, userId: preferences.userId, digest: preferences.digest })
          .from(preferences).where(eq(preferences.id, preferenceId));
        return { group: await readReminderGroup(tx, preferenceId, now, canDiscover), current };
      });
      if ("stale" in group) return false;
      if (!canDiscover()) throw new ReminderScanInterrupted();
      if (group.group || (includeDigest && group.current?.digest)) await queueDailyEnvelope({
        searchId: group.group?.searchId ?? group.current!.searchId,
        userId: group.group?.userId ?? group.current!.userId,
        batchOn: batchOn!, opportunities: group.group?.opportunities ?? [], includeDigest,
      }, foundation);
      return true;
    }
    // Discovery commits complete groups before moving its sole UUID cursor.
    // A crash can replay an enqueue, but cannot skip a group or split its mail.
    discovery: while (!frozenOnly && !discoveryComplete) {
      if (!canDiscover()) break;
      const range = notificationScanRange(scanStart!, cursor);
      if (range.phase === "complete") {
        if (!failedGroups.size && !await checkpoint(SCAN_COMPLETE)) { result.code = "stale"; return result; }
        discoveryComplete = true;
        break;
      }
      const page = await getDb().select({ id: preferences.id }).from(preferences)
        .where(and(or(eq(preferences.reminders, true), eq(preferences.digest, true)), range.atLeast ? gte(preferences.id, range.atLeast) : undefined,
          range.after ? gt(preferences.id, range.after) : undefined, range.before ? lt(preferences.id, range.before) : undefined))
        .orderBy(preferences.id).limit(pageSize);
      if (!page.length) {
        const next = range.phase === "suffix" ? SCAN_WRAP : SCAN_COMPLETE;
        if (!failedGroups.size && !await checkpoint(next)) { result.code = "stale"; return result; }
        cursor = next;
        discoveryComplete = next === SCAN_COMPLETE;
        continue;
      }
      for (const pref of page) {
        if (!canDiscover()) break discovery;
        if (failedGroups.has(pref.id)) continue;
        let processed = false;
        try {
          if (!await discoverGroup(pref.id, true)) { result.code = "stale"; return result; }
          processed = true;
        } catch (error) {
          if (scanInterrupted(error)) break discovery;
          workFailed = true; failedGroups.add(pref.id);
          logEvent({ event: "notification.failed", msg: "", code: "unknown" });
          try {
            // Re-read in a fresh transaction after a failed/aborted digest TX.
            if (!await discoverGroup(pref.id, false)) { result.code = "stale"; return result; }
            processed = true;
          } catch (fallbackError) {
            if (scanInterrupted(fallbackError)) break discovery;
            logEvent({ event: "notification.failed", msg: "", code: "unknown" });
          }
        }
        if (processed && !failedGroups.size) {
          try {
            if (!await checkpoint(pref.id)) { result.code = "stale"; return result; }
          } catch (error) {
            if (scanInterrupted(error)) break discovery;
            // Queue already committed. Preserve that selection; only its
            // checkpoint needs replay, never the digest-free fallback.
            workFailed = true; failedGroups.add(pref.id);
            logEvent({ event: "notification.failed", msg: "", code: "unknown" });
          }
        }
        // Continue locally, but never checkpoint over a failed preference. The
        // next invocation resumes from the last durable successful prefix.
        cursor = pref.id;
        if (processed) result.groups++;
      }
    }

    // Rank every durably discovered group, including prior partial invocations.
    // Unseen preferences beyond a partial cursor wait for the next invocation;
    // priority is global only once discovery completes. Frozen retries share it.
    const deferred = new Set<string>();
    const failedClaims = new Set<string>();
    const wait = deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    async function readyDelay(envelope: typeof deliveries.$inferSelect) {
      return getDb().transaction(async tx => {
        const [runtime] = await tx.select().from(runtimeTable).where(eq(runtimeTable.id, 1));
        const now = await moment(tx);
        if (!runtime || !owns(runtime, now) || now.toISOString().slice(0, 10) !== batchOn) return null;
        return Math.max(0, Math.max(envelope.retryAt?.getTime() ?? 0, envelope.leaseExpiresAt?.getTime() ?? 0,
          runtime.nextAttemptAt?.getTime() ?? 0, runtime.mailLeaseExpiresAt?.getTime() ?? 0) - now.getTime());
      });
    }
    async function attemptEnvelope(envelope: typeof deliveries.$inferSelect, reminderFallback = false) {
      let state: string | undefined;
      dispatching = true;
      try {
        if (reminderFallback) await prepareReminderOnlyRetry(envelope.id, ownedRun, foundation);
        if (canDispatch()) state = await dispatchEnvelope(envelope.id, ownedRun, foundation);
      } catch (error) {
        if (scanInterrupted(error)) throw error;
        workFailed = true; deferred.add(envelope.id); failedClaims.add(envelope.id);
        logEvent({ event: "notification.failed", msg: "", code: "unknown" });
      } finally { dispatching = false; }
      const [after] = await getDb().select().from(deliveries).where(eq(deliveries.id, envelope.id));
      if (after) {
        result.attempts += Math.max(0, after.attemptCount - envelope.attemptCount);
        if (!envelope.firstAttemptAt && after.firstAttemptAt) result.firstAttempts++;
      }
      // A dispatch may have committed its attempt before a later exception.
      // Its durable row still counts toward this invocation's 60-first cap.
      state ??= after?.state;
      if (state === "accepted" || state === "delivered") result.accepted++;
      if (state === "pending" && after?.attemptCount === envelope.attemptCount) deferred.add(envelope.id);
      return state;
    }
    while (canDispatch()) {
      const candidates = await getDb().select({ envelope: deliveries,
        priority: sql<number>`coalesce(min(${opportunities.lead}), 4)`,
        oldest: sql<string>`coalesce(min(${opportunities.dueOn}), ${deliveries.batchOn})`,
      }).from(deliveries).leftJoin(opportunities, eq(opportunities.envelopeId, deliveries.id))
        .where(and(inArray(deliveries.state, pendingStates), frozenOnly ? previousFrozen(batchOn!) : undefined,
          deferred.size ? notInArray(deliveries.id, [...deferred]) : undefined,
          result.firstAttempts >= firstAttemptLimit ? isNotNull(deliveries.firstAttemptAt) : undefined))
        .groupBy(deliveries.id)
        .orderBy(sql`coalesce(min(${opportunities.lead}), 4)`, sql`coalesce(min(${opportunities.dueOn}), ${deliveries.batchOn})`, deliveries.id)
        .limit(pageSize);
      if (!candidates.length) break;
      const { envelope } = candidates[0];
      const ready = await readyDelay(envelope);
      if (ready === null) { result.code = "stale"; return result; }
      if (ready + dispatchMargin >= remaining()) { deferred.add(envelope.id); continue; }
      if (ready > 0) {
        // Short waits keep the invocation bounded and allow reauthorization on
        // each loop; a long Retry-After stays persisted for the next invocation.
        await wait(Math.min(ready, 1000)); continue;
      }
      const state = await attemptEnvelope(envelope);
      if (state === "stale") { result.code = "stale"; return result; }
    }
    // Normal work has priority. Retry each failed claim at most once, taking a
    // snapshot so another failure cannot append itself to a poison loop.
    for (const id of [...failedClaims]) {
      while (canDispatch()) {
        const [envelope] = await getDb().select().from(deliveries).where(eq(deliveries.id, id));
        if (!envelope || !pendingStates.includes(envelope.state)
          || (!envelope.firstAttemptAt && result.firstAttempts >= firstAttemptLimit)) break;
        const ready = await readyDelay(envelope);
        if (ready === null) { result.code = "stale"; return result; }
        if (ready + dispatchMargin >= remaining()) break;
        if (ready > 0) { await wait(Math.min(ready, 1000)); continue; }
        const state = await attemptEnvelope(envelope, true);
        if (state === "stale") { result.code = "stale"; return result; }
        break;
      }
    }
    const [pending] = await getDb().select({ id: deliveries.id }).from(deliveries)
      .where(and(inArray(deliveries.state, pendingStates), frozenOnly ? previousFrozen(batchOn!) : undefined)).limit(1);
    const drained = !pending && enabled() && remaining() > 0;
    completed = !workFailed && !frozenOnly && discoveryComplete && drained;
    result.code = completed || (!workFailed && frozenOnly && drained) ? "ok" : "deferred";
    return result;
  } catch (error) {
    if (!scanInterrupted(error)) throw error;
    result.code = "deferred";
    return result;
  } finally {
    if (!await checkpoint(null, true)) result.code = "stale";
  }
}
