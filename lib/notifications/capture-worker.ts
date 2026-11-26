import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { notificationPreferences, notificationRuntime, searches } from "../db/schema";
import { mailOrigin } from "../email/config";
import { databaseNow } from "../email/meter";
import { captureBarrier } from "./capture";
import { DigestAccessInterrupted, reconcileDigestAccess } from "./digest-access";
import { observeWarningBatch } from "./warning-observer";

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
    if (!capture) return null;
    const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1)).for("update");
    if (!runtime || runtime.senderOrigin !== origin || runtime.projectId !== process.env.VERCEL_PROJECT_ID) return null;
    const now = await databaseNow(tx);
    if (runtime.leaseExpiresAt && runtime.leaseExpiresAt > now) return "busy" as const;
    const token = crypto.randomUUID();
    await tx.update(notificationRuntime).set({ leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 330_000) }).where(eq(notificationRuntime.id, 1));
    return { token, generation: runtime.generation, captureGeneration: capture.generation, on: now.toISOString().slice(0, 10) };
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
          and capture_protocol=1 and capture_generation=${ownedRun.captureGeneration}
          and lease_expires_at>clock_timestamp() and (clock_timestamp() at time zone 'UTC')::date=${ownedRun.on}::date) as owned`);
      return rows[0].owned;
    });
  }
  try {
    while (continuing()) {
      if (!await owns()) return { ...result, code: "stale" };
      const batch = await observeWarningBatch({ limit: 20, continueScan: continuing });
      result.plans += batch.plans; result.changes += batch.changes;
      if (batch.code === "disabled") return { ...result, code: "stale" };
      if (batch.code === "deferred" && (!continuing() || !batch.steps)) return result;
      if (!batch.plans) break;
    }
    if (!continuing()) return result;
    const page = await getDb().transaction(async tx => {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      return tx.select({ userId: notificationPreferences.userId, searchId: notificationPreferences.searchId })
      .from(notificationPreferences).innerJoin(searches, eq(searches.id, notificationPreferences.searchId)).where(sql`${searches.deletionRequestId} is null and (${notificationPreferences.digestAccessBaseline} is null
        or ${notificationPreferences.digestAccessBaseline}->>'captureGeneration'<>${String(run.captureGeneration)}
        or left(${notificationPreferences.digestAccessBaseline}->>'observedAt',10)<${run.on})`)
      .orderBy(notificationPreferences.id).limit(100);
    });
    for (const pref of page) {
      if (!continuing()) return result;
      if (!await owns()) return { ...result, code: "stale" };
      try { if (await reconcileDigestAccess(pref.userId, pref.searchId, { continueScan: continuing })) result.access++; }
      catch (error) { if (error instanceof DigestAccessInterrupted) return result; throw error; }
    }
    result.code = continuing() && page.length < 100 ? "ok" : "deferred";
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
