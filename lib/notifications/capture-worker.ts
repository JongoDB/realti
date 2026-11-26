import "server-only";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { notificationPreferences, notificationRuntime, searches } from "../db/schema";
import { mailOrigin } from "../email/config";
import { databaseNow } from "../email/meter";
import { logEvent } from "../log";
import { publishDigestFooterReadiness } from "./footer";
import { captureBarrier } from "./capture";
import { DigestAccessInterrupted, reconcileDigestAccess } from "./digest-access";
import { observeWarningBatch } from "./warning-observer";
import { cleanupCaptureBatch, type CaptureCleanupFailure } from "./capture-retention";

export type CaptureWorkerResult = { code: "ok" | "disabled" | "busy" | "deferred" | "stale"; plans: number; changes: number; access: number };
const captureBudget = 30_000; // Leaves the existing 240-second mail worker inside the 300-second route.

/** Existing authenticated Cron only; no mail configuration or send admission. */
export async function runNotificationCapture(options: { elapsed?: () => number } = {}): Promise<CaptureWorkerResult> {
  const result: CaptureWorkerResult = { code: "disabled", plans: 0, changes: 0, access: 0 };
  if (process.env.VERCEL_ENV !== "production" || !process.env.VERCEL_PROJECT_ID) return result;
  let origin: string;
  try { origin = mailOrigin(); } catch { return result; }
  const elapsed = options.elapsed ?? (() => performance.now());
  const began = elapsed();
  const continuing = () => elapsed() - began < captureBudget - 5000;
  const run = await getDb().transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    const capture = await captureBarrier(tx);
    const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1)).for("update");
    if (!runtime || runtime.senderOrigin !== origin || runtime.projectId !== process.env.VERCEL_PROJECT_ID) return null;
    await publishDigestFooterReadiness(tx, runtime);
    const now = await databaseNow(tx);
    if (runtime.leaseExpiresAt && runtime.leaseExpiresAt > now) return capture ? "busy" as const : null;
    const token = crypto.randomUUID();
    await tx.update(notificationRuntime).set({ leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 330_000) }).where(eq(notificationRuntime.id, 1));
    return { token, generation: runtime.generation, captureActive: capture !== null,
      captureGeneration: capture?.generation ?? runtime.captureGeneration ?? 0, on: now.toISOString().slice(0, 10) };
  });
  if (!run) return result;
  if (run === "busy") return { ...result, code: "busy" };
  const ownedRun = run;
  result.code = "deferred";
  async function owns() {
    return getDb().transaction(async tx => {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      const { rows } = await tx.execute<{ owned: boolean }>(sql`select exists(select 1 from notification_runtime
        where id=1 and lease_token=${ownedRun.token}::uuid and generation=${ownedRun.generation}
          and coalesce(capture_generation,0)=${ownedRun.captureGeneration}
          and ((${ownedRun.captureActive} and capture_protocol=1) or (not ${ownedRun.captureActive} and capture_protocol is null))
          and lease_expires_at>clock_timestamp() and (clock_timestamp() at time zone 'UTC')::date=${ownedRun.on}::date) as owned`);
      return rows[0].owned;
    });
  }
  try {
    // Access gets the first work share, independently of warning/backlog size.
    const canAccess = () => continuing() && elapsed() - began < 10_000;
    const visited = new Set<string>();
    let accessFailed = false;
    let accessComplete = !run.captureActive;
    accessPages: while (run.captureActive && canAccess()) {
      if (!await owns()) return { ...result, code: "stale" };
      const page = await getDb().transaction(async tx => {
        await tx.execute(sql`set local lock_timeout='2s'`);
        await tx.execute(sql`set local statement_timeout='5s'`);
        return tx.select({ id: notificationPreferences.id, userId: notificationPreferences.userId, searchId: notificationPreferences.searchId })
          .from(notificationPreferences).innerJoin(searches, eq(searches.id, notificationPreferences.searchId))
          .where(and(sql`${searches.deletionRequestId} is null and (${notificationPreferences.digestAccessBaseline} is null
            or ${notificationPreferences.digestAccessBaseline}->>'captureGeneration'<>${String(run.captureGeneration)}
            or left(${notificationPreferences.digestAccessBaseline}->>'observedAt',10)<${run.on})`,
            visited.size ? notInArray(notificationPreferences.id, [...visited]) : undefined))
          .orderBy(sql`${notificationPreferences.digestAccessBaseline}->>'observedAt' asc nulls first`, notificationPreferences.id).limit(100);
      });
      for (const pref of page) {
        if (!canAccess()) break accessPages;
        if (!await owns()) return { ...result, code: "stale" };
        visited.add(pref.id);
        try { if (await reconcileDigestAccess(pref.userId, pref.searchId, { continueScan: canAccess })) result.access++; }
        catch (error) {
          if (error instanceof DigestAccessInterrupted) break accessPages;
          accessFailed = true;
          // The row stays due. Skip it only for this invocation, retaining later
          // rows and emitting no identity, content or database diagnostics.
          await logEvent({ event: "notification.failed", msg: "", code: "unknown" });
        }
      }
      if (page.length < 100) { accessComplete = true; break; }
    }
    let retentionComplete = false;
    const failedRetention: CaptureCleanupFailure[] = [];
    const retentionBegan = elapsed();
    const canRetain = () => continuing() && elapsed() - retentionBegan < 5_000;
    while (canRetain()) {
      if (!await owns()) return { ...result, code: "stale" };
      const batch = await cleanupCaptureBatch({ continueScan: canRetain, excludeFailures: failedRetention });
      failedRetention.push(...batch.failures ?? []);
      if (batch.complete) { retentionComplete = true; break; }
      if (!batch.changes && !batch.itemTimes && !batch.failures?.length) break;
    }
    const failedPlans = new Set<string>();
    let observationComplete = !run.captureActive;
    while (run.captureActive && continuing()) {
      if (!await owns()) return { ...result, code: "stale" };
      const batch = await observeWarningBatch({ limit: 20, continueScan: continuing, excludePlanIds: [...failedPlans] });
      result.plans += batch.plans; result.changes += batch.changes;
      for (const id of batch.failedPlanIds) failedPlans.add(id);
      if (batch.code === "disabled") return { ...result, code: "stale" };
      if (!batch.plans && !batch.failedPlans) { observationComplete = batch.complete; break; }
      if (batch.code === "deferred" && (!continuing() || (!batch.steps && !batch.failedPlans))) break;
    }
    result.code = !run.captureActive ? "disabled"
      : continuing() && accessComplete && !accessFailed && retentionComplete && observationComplete && !failedPlans.size ? "ok" : "deferred";
    return result;
  } finally {
    // Never claim daily mail success, start a mail run or alter discovery state.
    await getDb().transaction(async tx => {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      await tx.update(notificationRuntime).set({ leaseToken: null, leaseExpiresAt: null })
        .where(and(eq(notificationRuntime.id, 1), eq(notificationRuntime.leaseToken, run.token), eq(notificationRuntime.generation, run.generation)));
    });
  }
}
