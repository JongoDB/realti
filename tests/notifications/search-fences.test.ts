vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, searches, notificationDeliveries, notificationOpportunities, notificationPreferences, notificationRuntime, steps } from "../../lib/db/schema";
import { queueDailyEnvelope, dispatchEnvelope } from "../../lib/notifications/envelopes";
import { notificationAccess, savePreferences } from "../../lib/notifications/preferences";
import { scheduleSearchDeletion, undoSearchDeletion } from "../../lib/data-rights/deletion";
import { MailFailure } from "../../lib/email/failure";
import { exportOwnNotifications } from "../../lib/notifications/data-rights";
import { resetApp } from "../helpers/db";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";

async function fence(searchId: string) {
  await getDb().update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, searchId));
}

describe("docs/specs/data-rights.md: notifications", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  function sending() {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
  }

  it("denies selectors, preferences and export with flags off and refuses queued sends after suspension", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    expect(queued).not.toBeNull();
    const run = await selectedRuntime();
    await fence(f.searchId);
    expect(await db.transaction(tx => notificationAccess(tx, f.owner.id, f.searchId))).toBeNull();
    expect(await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: false, copies: false })).toMatchObject({ ok: false, code: "not_found" });
    expect(await exportOwnNotifications(f.owner.id, f.searchId)).toBeNull();
    expect(await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps)).toBeNull();
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });

  it("fences the final provider admission after the envelope claim committed, without holding SQL locks over network", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime();
    sending();
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      // maintainMail, claimEnvelope, then the last admission before HTTP.
      if (++calls === 3) await fence(f.searchId);
      return original(work, config);
    });
    await dispatchEnvelope(queued!.id, run, deps);
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });

  it("permanently cancels claimed keys on a bare search fence, including after the fence is cleared", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    let now = new Date();
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport, now: () => now };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime(now);
    sending();
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      if (++calls === 3) {
        // The real claim committed, but no Schedule cancellation helper ran.
        expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0])
          .toMatchObject({ state: "claimed", reason: null, firstAttemptAt: now, attemptCount: 1 });
        expect(await db.select().from(mailAttempts)).toMatchObject([{ envelopeId: queued!.id, outcome: "reserved" }]);
        await fence(f.searchId); // Simulate a ledger re-fence before provider admission.
      }
      return original(work, config);
    });
    const result = await dispatchEnvelope(queued!.id, run, deps);
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect(result).toBe("skipped");
    const [cancelledKey] = await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId));
    expect(cancelledKey).toMatchObject({ state: "skipped", envelopeId: null });
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0])
      .toMatchObject({ state: "skipped", reason: "ineligible", firstAttemptAt: null, attemptCount: 0, leaseToken: null, leaseExpiresAt: null });

    await db.update(searches).set({ deletionRequestId: null }).where(eq(searches.id, f.searchId));
    now = new Date(now.getTime() + 1000); // Preserve the global provider pacing interval.
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps)).toBeNull();
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);

    // No actual provider attempt froze the day: a genuinely new key is eligible.
    const tomorrow = new Date(new Date(f.batchOn + "T00:00:00Z").getTime() + 86_400_000).toISOString().slice(0, 10);
    const [step] = await db.update(steps).set({ dueOn: tomorrow }).where(eq(steps.id, f.opportunities[0].stepId)).returning();
    const next = { ...f.opportunities[0], dueOn: tomorrow, lead: 1 as const,
      expiresAt: new Date(new Date(tomorrow + "T00:00:00Z").getTime() + 86_400_000),
      fingerprint: createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex") };
    const fresh = await queueDailyEnvelope({ ...f, userId: f.owner.id, opportunities: [next] }, deps);
    expect(fresh!.id).toBe(queued!.id);
    expect(await dispatchEnvelope(fresh!.id, run, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledOnce();
    expect(await db.select().from(mailAttempts)).toMatchObject([{ envelopeId: fresh!.id, outcome: "accepted" }]);
    expect((await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.id, cancelledKey.id)))[0]).toEqual(cancelledKey);
  });

  it.each(["envelope lease expired", "run lease expired", "run ownership lost"])("docs/specs/notifications.md: re-evaluates queued keys after %s before HTTP", async rejection => {
    const db = getDb();
    const f = await envelopeFixture(1);
    let now = new Date();
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport, now: () => now };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime(now);
    sending();
    const original = db.transaction.bind(db);
    let calls = 0;
    let pacing: Date | null = null;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      if (++calls === 3) {
        pacing = (await db.select().from(notificationRuntime))[0].nextAttemptAt;
        if (rejection === "envelope lease expired") await db.update(notificationDeliveries).set({ leaseExpiresAt: new Date(now.getTime() - 1) }).where(eq(notificationDeliveries.id, queued!.id));
        else await db.update(notificationRuntime).set(rejection === "run lease expired"
          ? { leaseExpiresAt: new Date(now.getTime() - 1) } : { leaseToken: crypto.randomUUID() }).where(eq(notificationRuntime.id, 1));
      }
      return original(work, config);
    });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("pending");
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0]).toMatchObject({
      state: "pending", reason: null, firstAttemptAt: null, attemptCount: 0, leaseToken: null, leaseExpiresAt: null,
    });
    expect((await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId)))[0]).toMatchObject({
      state: "selected", envelopeId: queued!.id, attemptedAt: null,
    });
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ nextAttemptAt: pacing, mailLeaseToken: null, mailLeaseExpiresAt: null });
    const freshRun = await selectedRuntime(now);
    expect(await dispatchEnvelope(queued!.id, freshRun, deps)).toBe("pending"); // Global pacing still applies.
    expect(transport.send).not.toHaveBeenCalled();
    now = new Date(now.getTime() + 1000);
    expect((await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps))!.id).toBe(queued!.id);
    expect(await dispatchEnvelope(queued!.id, freshRun, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledOnce();
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
  });

  it.each(["envelope lease expired", "run ownership lost"])("docs/specs/notifications.md: retains an uncertain attempt and frozen retry after %s before retry HTTP", async rejection => {
    const db = getDb();
    const f = await envelopeFixture(1);
    let now = new Date();
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" }))
      .mockRejectedValueOnce(new MailFailure("transport")) };
    const deps = { evaluate: fakeEligibility(), transport, now: () => now, random: () => 0 };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime(now);
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("pending");
    const beforeAttempts = await db.select().from(mailAttempts);
    const [before] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    const beforeKeys = await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId));
    expect(beforeAttempts[0].outcome).toBe("unknown");
    now = new Date(now.getTime() + 1000);
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      if (++calls === 3) {
        if (rejection === "envelope lease expired") await db.update(notificationDeliveries).set({ leaseExpiresAt: new Date(now.getTime() - 1) }).where(eq(notificationDeliveries.id, queued!.id));
        else await db.update(notificationRuntime).set({ leaseToken: crypto.randomUUID() }).where(eq(notificationRuntime.id, 1));
      }
      return original(work, config);
    });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("pending");
    expect(transport.send).toHaveBeenCalledOnce();
    expect(await db.select().from(mailAttempts)).toEqual(beforeAttempts);
    expect(await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId))).toEqual(beforeKeys);
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0]).toMatchObject({
      state: "pending", reason: before.reason, attemptCount: 1, firstAttemptAt: before.firstAttemptAt,
      signingIssuedAt: before.signingIssuedAt, signingKeyVersion: before.signingKeyVersion,
      senderFingerprint: before.senderFingerprint, recipientHash: before.recipientHash, hashKeyVersion: before.hashKeyVersion,
      preferenceRevision: before.preferenceRevision, userRevision: before.userRevision, retryAt: before.retryAt,
      leaseToken: null, leaseExpiresAt: null,
    });
    now = new Date(now.getTime() + 1000);
    const freshRun = await selectedRuntime(now);
    expect(await dispatchEnvelope(queued!.id, freshRun, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledTimes(2);
    const attempts = await db.select().from(mailAttempts);
    expect(attempts).toHaveLength(2);
    expect(attempts.find(a => a.id === beforeAttempts[0].id)).toEqual(beforeAttempts[0]);
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0].attemptCount).toBe(2);
  });

  async function suspendAndUndo(f: { owner: { id: string }; searchId: string }) {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const actor = { userId: f.owner.id, sessionCreatedAt: new Date() };
    expect(await scheduleSearchDeletion(actor, f.searchId, "PRIVATE-HOUSEHOLD-CANARY", crypto.randomUUID())).toMatchObject({ ok: true });
    expect(await undoSearchDeletion(actor, f.searchId)).toEqual({ ok: true });
  }

  it("permanently cancels queued keys at Schedule even when Undo precedes every dispatch, while a new normal window remains eligible", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const other = await envelopeFixture(1, "other-household@example.com");
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const otherQueued = await queueDailyEnvelope({ ...other, userId: other.owner.id }, deps);
    const beforePrefs = await db.select().from(notificationPreferences).orderBy(notificationPreferences.id);
    await suspendAndUndo(f);
    const run = await selectedRuntime();
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(transport.send).not.toHaveBeenCalled();
    expect(await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps)).toBeNull();
    const [oldKey] = await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId));
    expect(oldKey).toMatchObject({ state: "skipped", envelopeId: null, attemptedAt: null });
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, otherQueued!.id)))[0].state).toBe("pending");
    expect(await db.select().from(notificationPreferences).orderBy(notificationPreferences.id)).toEqual(beforePrefs);
    expect(await db.select().from(mailAttempts)).toHaveLength(0);

    const tomorrow = new Date(new Date(f.batchOn + "T00:00:00Z").getTime() + 86_400_000).toISOString().slice(0, 10);
    const [step] = await db.update(steps).set({ dueOn: tomorrow }).where(eq(steps.id, f.opportunities[0].stepId)).returning();
    const next = { ...f.opportunities[0], dueOn: tomorrow, lead: 1 as const,
      expiresAt: new Date(new Date(tomorrow + "T00:00:00Z").getTime() + 86_400_000),
      fingerprint: createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex") };
    const fresh = await queueDailyEnvelope({ ...f, userId: f.owner.id, opportunities: [next] }, deps);
    expect(fresh).not.toBeNull();
    expect(await dispatchEnvelope(fresh!.id, run, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledOnce();
    expect((await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.id, oldKey.id)))[0]).toMatchObject({ state: "skipped", envelopeId: null, attemptedAt: null });
  });

  it("cancels a claim before provider admission even when Schedule and Undo both commit before that admission", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    let now = new Date();
    const deps = { evaluate: fakeEligibility(), transport, now: () => now };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime(now);
    sending();
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      if (++calls === 3) await suspendAndUndo(f);
      return original(work, config);
    });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect((await db.select().from(searches).where(eq(searches.id, f.searchId)))[0].deletionRequestId).toBeNull();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);

    const [cancelledKey] = await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId));
    const [reset] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    const tomorrow = new Date(new Date(f.batchOn + "T00:00:00Z").getTime() + 86_400_000).toISOString().slice(0, 10);
    const [step] = await db.update(steps).set({ dueOn: tomorrow }).where(eq(steps.id, f.opportunities[0].stepId)).returning();
    const next = { ...f.opportunities[0], dueOn: tomorrow, lead: 1 as const,
      expiresAt: new Date(new Date(tomorrow + "T00:00:00Z").getTime() + 86_400_000),
      fingerprint: createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex") };
    const fresh = await queueDailyEnvelope({ ...f, userId: f.owner.id, opportunities: [next] }, deps);
    expect(fresh!.id).toBe(queued!.id);
    now = new Date(now.getTime() + 1000); // Honor the shared provider pacing interval.
    expect(await dispatchEnvelope(fresh!.id, run, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledOnce();
    expect(reset).toMatchObject({ state: "skipped", reason: "ineligible", firstAttemptAt: null, attemptCount: 0,
      signingIssuedAt: null, signingKeyVersion: null, senderFingerprint: null, recipientHash: null, hashKeyVersion: null,
      preferenceRevision: null, userRevision: null, runtimeGeneration: null, providerId: null, retryAt: null,
      leaseToken: null, leaseExpiresAt: null });
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, fresh!.id)))[0].attemptCount).toBe(1);
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
    expect((await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.id, cancelledKey.id)))[0]).toEqual(cancelledKey);
  });

  it.each(["accepted", "retryable failure"])("preserves an already handed-off %s outcome without restarting cancelled retries", async outcome => {
    const db = getDb();
    const f = await envelopeFixture(1);
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const transport = { send: vi.fn(async () => {
      await barrier;
      if (outcome !== "accepted") throw new MailFailure("transport");
      return { providerId: "synthetic-handed-off" };
    }) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime();
    sending();
    const sendingNow = dispatchEnvelope(queued!.id, run, deps);
    try {
      await vi.waitFor(() => expect(transport.send).toHaveBeenCalledOnce());
      await suspendAndUndo(f);
    } finally { release(); }
    const expected = outcome === "accepted" ? "accepted" : "unknown";
    expect(await sendingNow).toBe(expected);
    const [envelope] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    expect(envelope).toMatchObject({ state: expected, retryAt: null });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe(expected);
    expect(transport.send).toHaveBeenCalledOnce();
    const attempts = await db.select().from(mailAttempts);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].outcome).toBe(outcome === "accepted" ? "accepted" : "unknown");
    if (outcome === "accepted") expect(envelope.providerId).toBe("synthetic-handed-off");
  });


  it("cancels a queued retry after an uncertain provider attempt without refunding its reservation", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => { throw new MailFailure("transport"); }) };
    const deps = { evaluate: fakeEligibility(), transport, random: () => 0 };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime();
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("pending");
    const beforeAttempts = await db.select().from(mailAttempts);
    expect(beforeAttempts).toHaveLength(1);
    expect(beforeAttempts[0].outcome).toBe("unknown");
    await suspendAndUndo(f);
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("unknown");
    expect((await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id)))[0]).toMatchObject({ state: "unknown", retryAt: null });
    expect(await db.select().from(mailAttempts)).toEqual(beforeAttempts);
    expect(transport.send).toHaveBeenCalledOnce();
  });


  it("schedules with an unconfigured private mail runtime and all notification sending and key configuration absent", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    await db.delete(notificationRuntime);
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
    vi.stubEnv("MAIL_HASH_KEY", undefined);
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", undefined);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", undefined);
    vi.stubEnv("AUTH_RESEND_KEY", "");
    vi.stubEnv("EMAIL_FROM", "");
    expect(await scheduleSearchDeletion({ userId: f.owner.id, sessionCreatedAt: new Date() }, f.searchId, "PRIVATE-HOUSEHOLD-CANARY", crypto.randomUUID())).toMatchObject({ ok: true });
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ senderOrigin: null, projectId: null });
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });


  it("rolls back queue cancellation with the scheduling transaction rather than losing queued work on a failed schedule", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const beforeEnvelope = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    const beforeKeys = await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId));
    const original = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce((work, config) => original(async tx => {
      await work(tx);
      throw new Error("synthetic schedule rollback");
    }, config));
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    await expect(scheduleSearchDeletion({ userId: f.owner.id, sessionCreatedAt: new Date() }, f.searchId, "PRIVATE-HOUSEHOLD-CANARY", crypto.randomUUID())).rejects.toThrow("synthetic schedule rollback");
    expect((await db.select().from(searches).where(eq(searches.id, f.searchId)))[0].deletionRequestId).toBeNull();
    expect(await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id))).toEqual(beforeEnvelope);
    expect(await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.searchId, f.searchId))).toEqual(beforeKeys);
    const run = await selectedRuntime();
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("accepted");
    expect(transport.send).toHaveBeenCalledOnce();
  });


  it("keeps a prior uncertain attempt frozen when a later retry claim is cancelled before HTTP", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    let now = new Date();
    const transport = { send: vi.fn(async () => { throw new MailFailure("transport"); }) };
    const deps = { evaluate: fakeEligibility(), transport, now: () => now, random: () => 0 };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime(now);
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("pending");
    const beforeAttempts = await db.select().from(mailAttempts);
    const [beforeEnvelope] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    expect(beforeAttempts[0].outcome).toBe("unknown");
    now = new Date(now.getTime() + 1000);
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      if (++calls === 3) await suspendAndUndo(f);
      return original(work, config);
    });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("unknown");
    expect(transport.send).toHaveBeenCalledOnce();
    expect(await db.select().from(mailAttempts)).toEqual(beforeAttempts);
    const [envelope] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, queued!.id));
    expect(envelope).toMatchObject({ state: "unknown", retryAt: null, attemptCount: 2,
      firstAttemptAt: beforeEnvelope.firstAttemptAt, signingIssuedAt: beforeEnvelope.signingIssuedAt,
      signingKeyVersion: beforeEnvelope.signingKeyVersion, senderFingerprint: beforeEnvelope.senderFingerprint,
      recipientHash: beforeEnvelope.recipientHash, hashKeyVersion: beforeEnvelope.hashKeyVersion,
      preferenceRevision: beforeEnvelope.preferenceRevision, userRevision: beforeEnvelope.userRevision });
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("unknown");
    expect(transport.send).toHaveBeenCalledOnce();
  });

});
