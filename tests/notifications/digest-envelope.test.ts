vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailAttempts, homes, notificationDeliveries, notificationDigestItems, notificationRuntime, searchChanges } from "../../lib/db/schema";
import { resetApp } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";
import { savePreferences } from "../../lib/notifications/preferences";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { activeRecipientHash } from "../../lib/email/keys";
import { MailFailure } from "../../lib/email/failure";
import { evaluateReminder, readReminderGroup } from "../../lib/notifications/reminders";
import * as digestAccess from "../../lib/notifications/digest-access";
import * as digestSources from "../../lib/notifications/digest-sources";
import { evaluateDigest } from "../../lib/notifications/digest";
import { queueDailyEnvelope, dispatchEnvelope } from "../../lib/notifications/envelopes";
import { selectedRuntime } from "./fixtures";
import { runNotificationWorker } from "../../lib/notifications/worker";

const began = new Date("2026-11-16T12:00:00Z");
const weekly = new Date("2026-11-30T12:00:00Z");
describe("docs/specs/notifications.md: weekly changes share the daily envelope", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(began); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  async function fixture() {
    const { mailer } = await resetApp();
    const f = await datedReminderFixture(3, "digest-fold@example.invalid", "2026-11-30");
    await f.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-11-15T00:00:00Z") });
    // The original date evidence predates digest opt-in; only the later home change belongs in this digest.
    vi.setSystemTime(new Date(began.getTime() + 1));
    await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: true, copies: false });
    await reconcileDigestAccess(f.owner.id, f.searchId);
    const [home] = await f.db.insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://listing.example.invalid/private", canonicalUrl: "https://listing.example.invalid/private", savedByUserId: f.owner.id, addressLine: "PRIVATE-ADDRESS" }).returning();
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.added", originId: home.id, homeId: home.id, captureGeneration: 1, occurredAt: new Date("2026-11-25T12:00:00Z") });
    vi.setSystemTime(weekly);
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-digest-fold-webhook"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "123 Test Fixture Avenue, Test City, PA 00000");
    return { ...f, mailer };
  }
  it("folds three due reminders and visible weekly changes into one charged envelope", async () => {
    const f = await fixture(); const { mailer } = f;
    const result = await runNotificationWorker({ now: () => new Date(), transport: mailer, elapsed: () => 0, wait: async ms => { vi.setSystemTime(new Date(Date.now() + ms)); } });
    expect(result).toMatchObject({ accepted: 1, firstAttempts: 1 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ subject: "Realti: Plan reminders and weekly updates" });
    expect(mailer.sent[0].text).toContain("Due today in your Plan: 3 steps");
    expect(mailer.sent[0].text).toContain("Homes: 1");
    expect(mailer.sent[0].text).not.toContain("PRIVATE-");
    expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
    expect((await f.db.select().from(notificationDigestItems))).toMatchObject([{ outcome: "accepted" }]);
    expect((await f.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.searchId, f.searchId)))).toMatchObject([{ digest: true, reminders: true, state: "accepted" }]);
    expect((await f.db.execute(sql`select count(*)::int as n from notification_opportunities where kind='digest'`)).rows[0].n).toBe(1);
  });
  it("sends only reminders when the footer disappears before the first attempt and releases unused digest keys", async () => {
    const f = await fixture();
    const deps = { now: () => new Date(), transport: f.mailer, digestLifecycle: true,
      evaluate: (tx: Parameters<typeof evaluateDigest>[0], opportunity: Parameters<typeof evaluateDigest>[1]) =>
        opportunity.kind === "digest" ? evaluateDigest(tx, opportunity, new Date()) : evaluateReminder(tx, opportunity, new Date()) };
    const [pref] = (await f.db.execute<{ id: string }>(sql`select id from notification_preferences where user_id=${f.owner.id}`)).rows;
    const group = await f.db.transaction(tx => readReminderGroup(tx, pref.id, new Date()));
    if (!group) throw new Error("fixture reminder group");
    const envelope = await queueDailyEnvelope({ ...group, includeDigest: true }, deps);
    expect(envelope?.digest).toBe(true); expect(await f.db.select().from(notificationDigestItems)).toHaveLength(1);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "");
    const run = await selectedRuntime();
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("accepted");
    expect(f.mailer.sent[0].subject).toBe("Realti: Plan reminders");
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
  });

  it("rolls an incomplete digest group back without advancing its cursor when selection exhausts discovery time", async () => {
    const f = await fixture();
    await savePreferences(f.owner.id, f.searchId, { reminders: false, digest: true, copies: false });
    let spent = 0;
    const original = digestSources.readDigestCandidates;
    const observed = vi.spyOn(digestSources, "readDigestCandidates").mockImplementation(async (...args) => {
      const page = await original(...args); spent = 190_000; return page;
    });
    try {
      expect(await runNotificationWorker({ now: () => new Date(), transport: f.mailer, elapsed: () => spent })).toMatchObject({ code: "deferred", groups: 0, attempts: 0 });
      expect(await f.db.select().from(notificationDeliveries)).toHaveLength(0);
      expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
      expect(f.mailer.sent).toHaveLength(0);
    } finally { observed.mockRestore(); }
  });

  it("retains consumed digest keys after an uncertain send is canceled by opt-out", async () => {
    const f = await fixture();
    const deps = { now: () => new Date(), transport: f.mailer, digestLifecycle: true,
      evaluate: (tx: Parameters<typeof evaluateDigest>[0], opportunity: Parameters<typeof evaluateDigest>[1]) =>
        opportunity.kind === "digest" ? evaluateDigest(tx, opportunity, new Date()) : evaluateReminder(tx, opportunity, new Date()) };
    const [pref] = (await f.db.execute<{ id: string }>(sql`select id from notification_preferences where user_id=${f.owner.id}`)).rows;
    const group = await f.db.transaction(tx => readReminderGroup(tx, pref.id, new Date()));
    const envelope = await queueDailyEnvelope({ ...group!, includeDigest: true }, deps);
    f.mailer.outcomes.push("unknown"); const run = await selectedRuntime();
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: false, copies: false });
    vi.setSystemTime(new Date(Date.now() + 3000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("unknown");
    expect(f.mailer.sent).toHaveLength(1);
    expect(await f.db.select().from(notificationDigestItems)).toMatchObject([{ outcome: "unknown", envelopeId: envelope!.id }]);
    expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
  });
  it("releases digest selection keys when a local configuration failure proves no provider attempt", async () => {
    const f = await fixture();
    await savePreferences(f.owner.id, f.searchId, { reminders: false, digest: true, copies: false });
    const deps = { now: () => new Date(), transport: f.mailer, digestLifecycle: true,
      evaluate: (tx: Parameters<typeof evaluateDigest>[0], opportunity: Parameters<typeof evaluateDigest>[1]) => evaluateDigest(tx, opportunity, new Date()) };
    const envelope = await queueDailyEnvelope({ searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-30", opportunities: [], includeDigest: true }, deps);
    f.mailer.outcomes.push(new MailFailure("configuration"));
    expect(await dispatchEnvelope(envelope!.id, await selectedRuntime(), deps)).toBe("failed");
    expect(f.mailer.sent).toHaveLength(0); expect(await f.db.select().from(mailAttempts)).toHaveLength(0);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
  });
  it("keeps the six-envelope recipient cap and moves an unattempted digest to the next daily slot", async () => {
    const f = await fixture(); const hash = activeRecipientHash(f.owner.email);
    await f.db.insert(mailAttempts).values(Array.from({ length: 6 }, () => ({ kind: "notification", recipientHash: hash.hash, hashKeyVersion: hash.version, outcome: "accepted", reservedAt: new Date() })));
    const deps = { now: () => new Date(), transport: f.mailer, elapsed: () => 0, wait: async (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); } };
    expect(await runNotificationWorker(deps)).toMatchObject({ code: "deferred", attempts: 0, accepted: 0 });
    expect(f.mailer.sent).toHaveLength(0);
    const [held] = await f.db.select().from(notificationDigestItems);
    expect(held).toMatchObject({ outcome: "selected", attemptedAt: null });
    vi.setSystemTime(new Date(weekly.getTime() + 86400000 + 1000));
    expect(await runNotificationWorker(deps)).toMatchObject({ accepted: 1, firstAttempts: 1 });
    expect(f.mailer.sent).toHaveLength(1); expect(f.mailer.sent[0].subject).toBe("Realti: weekly updates");
    const [reported] = await f.db.select().from(notificationDigestItems);
    expect(reported.eventId).toBe(held.eventId); expect(reported.envelopeId).not.toBe(held.envelopeId);
    expect(reported.outcome).toBe("accepted"); expect(await f.db.select().from(mailAttempts)).toHaveLength(7);
  });

  it("defers rather than throwing when the dispatch budget expires during digest reauthorization", async () => {
    const f = await fixture();
    await savePreferences(f.owner.id, f.searchId, { reminders: false, digest: true, copies: false });
    const envelope = await queueDailyEnvelope({ searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-30", opportunities: [], includeDigest: true }, {
      now: () => new Date(), evaluate: (tx, opportunity) => evaluateDigest(tx, opportunity, new Date()),
    });
    expect(envelope?.digest).toBe(true);
    // A previously completed discovery leaves durable keys ready for claim.
    await f.db.update(notificationRuntime).set({ batchOn: "2026-11-30", cursor: "ffffffff-ffff-ffff-ffff-ffffffffffff" });
    let spent = 0; const original = digestSources.readDigestCandidates;
    const observed = vi.spyOn(digestSources, "readDigestCandidates").mockImplementation(async (...args) => {
      if (args[1].mode === "selected") spent = 230_000;
      return original(...args);
    });
    try {
      await expect(runNotificationWorker({ now: () => new Date(), transport: f.mailer, elapsed: () => spent }))
        .resolves.toMatchObject({ code: "deferred", attempts: 0, accepted: 0 });
      expect(f.mailer.sent).toHaveLength(0); expect(await f.db.select().from(mailAttempts)).toHaveLength(0);
      expect(await f.db.select().from(notificationDigestItems)).toMatchObject([{ outcome: "selected", attemptedAt: null }]);
      expect((await f.db.select().from(notificationRuntime))[0].leaseToken).toBeNull();
    } finally { observed.mockRestore(); }
  });

  it("dispatches durable reminders when digest access reconciliation exhausts discovery time", async () => {
    const f = await fixture();
    const [pref] = (await f.db.execute<{ id: string }>(sql`select id from notification_preferences where user_id=${f.owner.id}`)).rows;
    const group = await f.db.transaction(tx => readReminderGroup(tx, pref.id, new Date()));
    if (!group) throw new Error("fixture reminder group");
    const envelope = await queueDailyEnvelope(group, { now: () => new Date(), transport: f.mailer,
      evaluate: (tx, opportunity) => evaluateReminder(tx, opportunity, new Date()) });
    expect(envelope?.reminders).toBe(true);
    let spent = 0; const original = digestAccess.reconcileDigestAccess;
    const observed = vi.spyOn(digestAccess, "reconcileDigestAccess").mockImplementation(async (...args) => {
      spent = 190_000; return original(...args);
    });
    try {
      await expect(runNotificationWorker({ now: () => new Date(), transport: f.mailer, elapsed: () => spent }))
        .resolves.toMatchObject({ code: "deferred", groups: 0, accepted: 1 });
      expect(observed).toHaveBeenCalled(); expect(f.mailer.sent).toHaveLength(1);
      expect(f.mailer.sent[0].subject).toBe("Realti: Plan reminders");
      expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
      expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
    } finally { observed.mockRestore(); }
  });

});
