vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, mailAttempts, notificationDeliveries, notificationDigestItems, notificationOpportunities, notificationPreferences, notificationRuntime, searchChanges } from "../../lib/db/schema";
import * as meter from "../../lib/email/meter";
import * as logs from "../../lib/log";
import * as digestSources from "../../lib/notifications/digest-sources";
import { DigestScanInterrupted, evaluateDigest } from "../../lib/notifications/digest";
import { DigestAccessInterrupted, reconcileDigestAccess } from "../../lib/notifications/digest-access";
import * as envelopes from "../../lib/notifications/envelopes";
import * as reminders from "../../lib/notifications/reminders";
import { savePreferences } from "../../lib/notifications/preferences";
import * as scanOrder from "../../lib/notifications/scan-order";
import { runNotificationWorker } from "../../lib/notifications/worker";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { datedReminderFixture } from "./reminder-fixtures";
import { selectedRuntime } from "./fixtures";

const began = new Date("2026-11-16T12:00:00Z");
const weekly = new Date("2026-11-30T12:00:00Z");
const prefId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const db = () => getDb();
type Tx = Parameters<typeof reminders.readReminderGroup>[0];
async function lockTimeout(tx: Tx): Promise<never> {
  await tx.execute(sql`do $$ begin raise exception using errcode='55P03',message='PRIVATE-SQL-CANARY secret@example.invalid'; end $$`);
  throw new Error("unreachable fixture");
}

describe("docs/specs/notifications.md — RLT-56 I1 digest failures never block other reminders", () => {
  let mailer: Awaited<ReturnType<typeof resetApp>>["mailer"];
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(began);
    ({ mailer } = await resetApp());
    await db().insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1,
      captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-11-15T00:00:00Z") });
    vi.spyOn(scanOrder, "notificationScanStart").mockReturnValue(scanOrder.SCAN_WRAP);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });
  async function group(n: number, digest = false) {
    const f = await datedReminderFixture(1, `isolation-${n}@example.invalid`, "2026-11-30");
    await db().update(notificationPreferences).set({ id: prefId(n) }).where(eq(notificationPreferences.searchId, f.searchId));
    if (digest) {
      vi.setSystemTime(new Date(began.getTime() + 1));
      await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: true, copies: false });
      await reconcileDigestAccess(f.owner.id, f.searchId);
      const [home] = await db().insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://listing.example.invalid/isolation",
        canonicalUrl: "https://listing.example.invalid/isolation", savedByUserId: f.owner.id }).returning();
      await db().insert(searchChanges).values({ searchId: f.searchId, kind: "home.added", originId: home.id, homeId: home.id, captureGeneration: 1,
        occurredAt: new Date("2026-11-25T12:00:00Z") });
    }
    return { ...f, preferenceId: prefId(n) };
  }
  function activate() {
    vi.setSystemTime(weekly);
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-isolation-webhook");
    vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid"); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "123 Fictional Fixture Way, Test City, ZZ 00000");
  }
  const options = () => ({ now: () => new Date(), transport: mailer, elapsed: () => 0, random: () => 0,
    wait: async (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); } });
  async function queue(f: Awaited<ReturnType<typeof group>>, includeDigest?: boolean) {
    const value = await db().transaction(tx => reminders.readReminderGroup(tx, f.preferenceId, new Date()));
    if (!value) throw new Error("fixture group unavailable");
    const envelope = await envelopes.queueDailyEnvelope({ ...value, includeDigest }, { now: () => new Date(), transport: mailer, digestLifecycle: true,
      evaluate: (tx, opportunity) => opportunity.kind === "digest" ? evaluateDigest(tx, opportunity, new Date()) : reminders.evaluateReminder(tx, opportunity, new Date()) });
    if (!envelope) throw new Error("fixture envelope unavailable");
    return { ...f, envelope };
  }
  async function runtime() { return (await db().select().from(notificationRuntime))[0]; }

  it("a real source-query 55P03 falls back to reminders and dispatches a durably queued prefix without recording success", async () => {
    const prefix = await group(1), broken = await group(2, true); activate();
    await queue(prefix);
    const original = digestSources.readDigestCandidates;
    vi.spyOn(digestSources, "readDigestCandidates").mockImplementation((tx, input) => input.searchId === broken.searchId ? lockTimeout(tx) : original(tx, input));
    const logging = vi.spyOn(logs, "logEvent"), streams = captureLogStreams();
    try {
      expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", accepted: 2, attempts: 2, firstAttempts: 2 });
      expect(mailer.sent.map(mail => mail.to).sort()).toEqual([prefix.owner.email, broken.owner.email].sort());
      expect(mailer.sent.every(mail => mail.subject === "Realti: Plan reminders")).toBe(true);
      expect(await db().select().from(mailAttempts)).toHaveLength(2);
      expect(await runtime()).toMatchObject({ cursor: prefix.preferenceId, lastSuccessAt: null, leaseToken: null });
      expect(logging.mock.calls.filter(([event]) => event.event === "notification.failed").map(([event]) => event))
        .toEqual([{ event: "notification.failed", msg: "", code: "unknown" }]);
      expect(streams.lines().join("\n")).not.toMatch(/PRIVATE-SQL-CANARY|secret@example.invalid|55P03/);
    } finally { streams.restore(); }
  });

  it("both failed group reads leave a retryable prefix, send later groups once, and recover on the next invocation", async () => {
    const prefix = await group(1), broken = await group(2), later = await group(3); activate();
    const original = reminders.readReminderGroup; let failures = 0;
    const blocked = vi.spyOn(reminders, "readReminderGroup").mockImplementation((tx, id, ...rest) => {
      if (id === broken.preferenceId) { failures++; return lockTimeout(tx); }
      return original(tx, id, ...rest);
    });
    const first = await runNotificationWorker(options());
    expect(first).toMatchObject({ code: "deferred", accepted: 2, firstAttempts: 2 });
    expect(failures).toBe(2);
    expect(mailer.sent.map(mail => mail.to).sort()).toEqual([prefix.owner.email, later.owner.email].sort());
    expect(await runtime()).toMatchObject({ cursor: prefix.preferenceId, lastSuccessAt: null, leaseToken: null });
    blocked.mockRestore();
    expect(await runNotificationWorker(options())).toMatchObject({ code: "ok", accepted: 1, firstAttempts: 1 });
    expect(mailer.sent.map(mail => mail.to).sort()).toEqual([prefix.owner.email, broken.owner.email, later.owner.email].sort());
    expect((await runtime()).lastSuccessAt).not.toBeNull();
  });

  it("a persistent source failure drops only the unused digest from an existing unfrozen combined envelope", async () => {
    const f = await group(1, true); activate();
    const value = await db().transaction(tx => reminders.readReminderGroup(tx, f.preferenceId, new Date()));
    if (!value) throw new Error("fixture group unavailable");
    const combined = await envelopes.queueDailyEnvelope({ ...value, includeDigest: true }, { now: () => new Date(), transport: mailer, digestLifecycle: true,
      evaluate: (tx, opportunity) => opportunity.kind === "digest" ? evaluateDigest(tx, opportunity, new Date()) : reminders.evaluateReminder(tx, opportunity, new Date()) });
    expect(combined).toMatchObject({ digest: true, reminders: true, firstAttemptAt: null, signingIssuedAt: null });
    expect(await db().select().from(notificationDigestItems)).toHaveLength(1);
    const original = digestSources.readDigestCandidates;
    vi.spyOn(digestSources, "readDigestCandidates").mockImplementation((tx, input) => input.searchId === f.searchId ? lockTimeout(tx) : original(tx, input));

    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", accepted: 1, attempts: 1, firstAttempts: 1 });
    expect(mailer.sent).toHaveLength(1); expect(mailer.sent[0].subject).toBe("Realti: Plan reminders");
    expect(mailer.sent[0].text).not.toContain("Homes:");
    expect(await db().select().from(mailAttempts)).toMatchObject([{ envelopeId: combined!.id, outcome: "accepted" }]);
    expect(await db().select().from(notificationDigestItems)).toEqual([]);
    expect((await db().select().from(notificationOpportunities).where(eq(notificationOpportunities.kind, "digest"))))
      .toMatchObject([{ state: "skipped", attemptedAt: null, envelopeId: null }]);
    expect((await db().select().from(notificationDeliveries).where(eq(notificationDeliveries.id, combined!.id)))[0])
      .toMatchObject({ state: "accepted", digest: false, reminders: true, attemptCount: 1 });
    expect(await runtime()).toMatchObject({ cursor: null, lastSuccessAt: null, leaseToken: null });
  });

  it("a claim transaction's real 55P03 defers only that envelope and sends later envelopes without a poison loop", async () => {
    const a = await group(1), b = await group(2); activate();
    const ordered = [await queue(a), await queue(b)].sort((x, y) => x.envelope.id.localeCompare(y.envelope.id));
    await db().update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: scanOrder.SCAN_COMPLETE });
    const original = meter.reserveMailAttempt; let failures = 0;
    vi.spyOn(meter, "reserveMailAttempt").mockImplementation((tx, input, now) => {
      if (input.envelopeId === ordered[0].envelope.id) { failures++; return lockTimeout(tx); }
      return original(tx, input, now);
    });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", accepted: 1, attempts: 1, firstAttempts: 1 });
    expect(failures).toBe(2); expect(mailer.sent.map(mail => mail.to)).toEqual([ordered[1].owner.email]);
    expect(await db().select().from(mailAttempts)).toHaveLength(1);
    expect((await db().select().from(notificationDeliveries).where(eq(notificationDeliveries.id, ordered[0].envelope.id)))[0])
      .toMatchObject({ state: "pending", attemptCount: 0, firstAttemptAt: null });
    expect(await runtime()).toMatchObject({ lastSuccessAt: null, leaseToken: null });
  });

  it("retries a failed unsigned combined claim once after the main pass, releasing only its unused digest keys", async () => {
    const combined = await group(1, true), other = await group(2); activate();
    const a = await queue(combined, true), b = await queue(other);
    await db().update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: scanOrder.SCAN_COMPLETE });
    const originalSource = digestSources.readDigestCandidates; let failed = false;
    vi.spyOn(digestSources, "readDigestCandidates").mockImplementation((tx, input) => {
      if (!failed && input.searchId === a.searchId && input.mode === "selected") { failed = true; return lockTimeout(tx); }
      return originalSource(tx, input);
    });
    const calls: string[] = [], originalDispatch = envelopes.dispatchEnvelope;
    vi.spyOn(envelopes, "dispatchEnvelope").mockImplementation((id, ...rest) => { calls.push(id); return originalDispatch(id, ...rest); });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", attempts: 2, firstAttempts: 2, accepted: 2 });
    expect(calls).toEqual([...([a.envelope.id, b.envelope.id].sort()), a.envelope.id]);
    expect(mailer.sent.map(mail => mail.to)).toEqual([b.owner.email, a.owner.email]);
    expect(mailer.sent.every(mail => mail.subject === "Realti: Plan reminders")).toBe(true);
    expect(await db().select().from(notificationDigestItems)).toEqual([]);
    expect(await db().select().from(notificationOpportunities).where(eq(notificationOpportunities.kind, "digest")))
      .toMatchObject([{ state: "skipped", attemptedAt: null, envelopeId: null }]);
    expect(await db().select().from(mailAttempts)).toHaveLength(2);
    expect(await runtime()).toMatchObject({ lastSuccessAt: null, leaseToken: null });
  });

  it("a failed frozen retry preserves uncertain digest keys and retries the identical signed payload", async () => {
    const f = await group(1, true); activate(); const queued = await queue(f, true);
    const dependencies = { now: () => new Date(), transport: mailer, digestLifecycle: true,
      evaluate: (tx: Tx, opportunity: Parameters<typeof evaluateDigest>[1]) => opportunity.kind === "digest" ? evaluateDigest(tx, opportunity, new Date()) : reminders.evaluateReminder(tx, opportunity, new Date()) };
    mailer.outcomes.push("unknown");
    expect(await envelopes.dispatchEnvelope(queued.envelope.id, await selectedRuntime(), dependencies)).toBe("pending");
    const [frozen] = await db().select().from(notificationDeliveries);
    const [selected] = await db().select().from(notificationDigestItems);
    vi.setSystemTime(new Date(weekly.getTime() + 4000));
    await db().update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: scanOrder.SCAN_COMPLETE, leaseToken: null, leaseExpiresAt: null });
    const original = digestSources.readDigestCandidates; let failed = false;
    vi.spyOn(digestSources, "readDigestCandidates").mockImplementation((tx, input) => {
      if (!failed && input.mode === "selected") { failed = true; return lockTimeout(tx); }
      return original(tx, input);
    });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", attempts: 1, firstAttempts: 0, accepted: 1 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].subject).toBe("Realti: Plan reminders and weekly updates");
    expect(await db().select().from(notificationDigestItems)).toEqual([{ ...selected, outcome: "accepted" }]);
    expect((await db().select().from(notificationDeliveries))[0]).toMatchObject({ state: "accepted", digest: true,
      firstAttemptAt: frozen.firstAttemptAt, signingIssuedAt: frozen.signingIssuedAt, fingerprint: frozen.fingerprint, counts: frozen.counts, attemptCount: 2 });
    expect(await db().select().from(mailAttempts)).toHaveLength(2);
  });

  it("does not retry a failed claim when later dispatch uses the remaining provider margin", async () => {
    const a = await group(1), b = await group(2); activate();
    const ordered = [await queue(a), await queue(b)].sort((x, y) => x.envelope.id.localeCompare(y.envelope.id));
    await db().update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: scanOrder.SCAN_COMPLETE });
    const reserve = meter.reserveMailAttempt; let failures = 0, spent = 0;
    vi.spyOn(meter, "reserveMailAttempt").mockImplementation((tx, input, now) => {
      if (input.envelopeId === ordered[0].envelope.id) { failures++; return lockTimeout(tx); }
      return reserve(tx, input, now);
    });
    const original = mailer.send.bind(mailer);
    const result = await runNotificationWorker({ ...options(), elapsed: () => spent, transport: { async send(mail) {
      const receipt = await original(mail); spent = 230_000; return receipt;
    } } });
    expect(result).toMatchObject({ code: "deferred", accepted: 1, attempts: 1, firstAttempts: 1 });
    expect(failures).toBe(1); expect(mailer.sent.map(mail => mail.to)).toEqual([ordered[1].owner.email]);
    expect(await db().select().from(mailAttempts)).toHaveLength(1);
  });

  it("a checkpoint failure after a committed combined queue never falls back or releases its digest", async () => {
    await group(1, true); activate();
    const originalQueue = envelopes.queueDailyEnvelope, originalLock = meter.lockMailRuntime;
    let checkpointArmed = false; const queued: (boolean | undefined)[] = [];
    vi.spyOn(envelopes, "queueDailyEnvelope").mockImplementation(async (input, dependencies) => {
      const value = await originalQueue(input, dependencies);
      queued.push(input.includeDigest); if (input.includeDigest) checkpointArmed = true;
      return value;
    });
    vi.spyOn(meter, "lockMailRuntime").mockImplementation(tx => {
      if (checkpointArmed) { checkpointArmed = false; return lockTimeout(tx); }
      return originalLock(tx);
    });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", attempts: 1, firstAttempts: 1, accepted: 1 });
    expect(queued).toEqual([true]);
    expect(mailer.sent).toHaveLength(1); expect(mailer.sent[0].subject).toBe("Realti: Plan reminders and weekly updates");
    expect(await db().select().from(notificationDigestItems)).toMatchObject([{ outcome: "accepted" }]);
    expect(await db().select().from(mailAttempts)).toHaveLength(1);
    expect(await runtime()).toMatchObject({ cursor: null, lastSuccessAt: null, leaseToken: null });
  });

  it("counts committed first attempts after a post-HTTP dispatch exception and continues to another envelope", async () => {
    const a = await group(1), b = await group(2); activate();
    const ordered = [await queue(a), await queue(b)].sort((x, y) => x.envelope.id.localeCompare(y.envelope.id));
    await db().update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: scanOrder.SCAN_COMPLETE });
    const original = envelopes.dispatchEnvelope;
    vi.spyOn(envelopes, "dispatchEnvelope").mockImplementation(async (id, ...args) => {
      const result = await original(id, ...args);
      if (id === ordered[0].envelope.id) throw Object.assign(new Error("PRIVATE-POST-HTTP"), { code: "40001" });
      return result;
    });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", attempts: 2, firstAttempts: 2 });
    expect(mailer.sent).toHaveLength(2); expect(await db().select().from(mailAttempts)).toHaveLength(2);
    expect((await db().select().from(notificationDeliveries)).every(row => row.state === "accepted")).toBe(true);
    expect(await runtime()).toMatchObject({ lastSuccessAt: null, leaseToken: null });
  });

  it.each([reminders.ReminderScanInterrupted, DigestScanInterrupted, DigestAccessInterrupted])("%s remains a soft stop without a reminder fallback", async Interrupted => {
    await group(1); activate(); let reads = 0;
    vi.spyOn(reminders, "readReminderGroup").mockImplementation(async () => { reads++; throw new Interrupted(); });
    expect(await runNotificationWorker(options())).toMatchObject({ code: "deferred", attempts: 0 });
    expect(reads).toBe(1); expect(mailer.sent).toEqual([]);
    expect(await runtime()).toMatchObject({ cursor: null, lastSuccessAt: null, leaseToken: null });
  });
});
