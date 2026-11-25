import { captureLogStreams } from "../helpers/log-streams";
vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailDispatches, mailAttempts, notificationDeliveries, notificationRuntime } from "../../lib/db/schema";
import { MailFailure, providerFailure } from "../../lib/email/failure";
import { getMailer } from "../../lib/email/mailer";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { activeRecipientHash } from "../../lib/email/keys";
import { dispatchEnvelope, queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { resetApp } from "../helpers/db";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";

const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
describe("docs/specs/notifications.md · docs/specs/ci-hardening.md RLT-30 — reviewed delivery boundaries", () => {
  beforeEach(async () => { await resetApp(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(noon); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  it("magic links ignore every NOTIFY pause while still respecting the shared cap", async () => {
    const { db, mailer } = await resetApp();
    await db.insert(notificationRuntime).values({ id: 1 });
    for (const reason of ["daily_quota", "monthly_quota", "configuration", "payload_mismatch"]) {
      await db.update(notificationRuntime).set({ pauseReason: reason, pausedUntil: null });
      await deliverMagicLink({ email: `${reason}@example.com`, url: "https://example.com/sign-in", token: "synthetic" });
    }
    expect(mailer.sent).toHaveLength(4);
    const hash = activeRecipientHash("usage@example.com");
    await db.insert(mailAttempts).values(Array.from({ length: 96 }, () => ({ kind: "offer", recipientHash: hash.hash, hashKeyVersion: hash.version })));
    await deliverMagicLink({ email: "capped@example.com", url: "https://example.com/sign-in", token: "synthetic" });
    expect(mailer.sent).toHaveLength(4);
    expect(await db.select().from(mailAttempts)).toHaveLength(100);
  });
  it("missing hash keys propagate; an already limited magic link never reserves", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("MAIL_HASH_KEY", "");
    await expect(deliverMagicLink({ email: "broken@example.com", url: "https://example.com/sign-in", token: "synthetic" })).rejects.toThrow("MAIL_HASH_KEY");
    await db.insert(emailDispatches).values(Array.from({ length: 5 }, () => ({ kind: "magic_link", email: "limited@example.com" })));
    await expect(deliverMagicLink({ email: "limited@example.com", url: "https://example.com/sign-in", token: "synthetic" }))
      .rejects.toMatchObject({ statusCode: 429, body: { code: "email_rate", retryAfter: expect.any(Number) } });
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect(mailer.sent).toHaveLength(0);
  });
  it("local configuration failures and core provider configuration failures never pause NOTIFY", async () => {
    const { db, mailer } = await resetApp();
    const logs = captureLogStreams();
    for (const failure of [new MailFailure("configuration"), providerFailure("invalid_api_key", 401, null)]) {
      mailer.outcomes.push(failure);
      await expect(getMailer().send({ kind: "invitation", to: "invite@example.com", subject: "Synthetic", text: "Synthetic" })).rejects.toThrow("configuration");
      expect((await db.select().from(notificationRuntime))[0].pauseReason).toBeNull();
    }
    expect(logs.lines().map(line => JSON.parse(line)).filter(e => e.event.startsWith("notification."))).toEqual([]);
    logs.restore();
  });
  it("later core quota errors cannot shorten monthly or indefinite NOTIFY pauses", async () => {
    const { db, mailer } = await resetApp();
    const later = new Date(noon.getTime() + 31 * 86400000);
    await db.insert(notificationRuntime).values({ id: 1, pauseReason: "monthly_quota", pausedUntil: later });
    mailer.outcomes.push(providerFailure("daily_quota_exceeded", 429, null));
    await expect(getMailer().send({ kind: "invitation", to: "invite@example.com", subject: "Synthetic", text: "Synthetic" })).rejects.toThrow("daily_quota");
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ pauseReason: "monthly_quota", pausedUntil: later });
    await db.update(notificationRuntime).set({ pauseReason: "configuration", pausedUntil: null });
    mailer.outcomes.push(providerFailure("monthly_quota_exceeded", 429, null));
    await expect(getMailer().send({ kind: "offer", to: "offer@example.com", subject: "Synthetic", text: "Synthetic" })).rejects.toThrow("monthly_quota");
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ pauseReason: "configuration", pausedUntil: null });
  });
  it.each([["daily_quota_exceeded", 1], ["monthly_quota_exceeded", 31]] as const)("%s expires and permits NOTIFY without reselecting its sender", async (name, days) => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date(), random: () => 0 };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    mailer.outcomes.push(providerFailure(name, 429, "1"));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    const [runtime] = await db.select().from(notificationRuntime);
    expect(runtime.pausedUntil?.getTime()).toBe(noon.getTime() + days * 86400000);
    vi.setSystemTime(new Date(noon.getTime() + 1000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
    // The original reminder expires before quota reset. A fresh envelope at reset
    // proves the pause itself expires without resetting sender identity.
    vi.setSystemTime(new Date(noon.getTime() + days * 86400000));
    const fresh = await envelopeFixture(1, "fresh@example.com"); const nextRun = await selectedRuntime();
    const next = await queueDailyEnvelope({ ...fresh, userId: fresh.owner.id }, deps);
    expect(await dispatchEnvelope(next!.id, nextRun, deps)).toBe("accepted");
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ generation: runtime.generation, senderOrigin: runtime.senderOrigin });
  });
  it.each([["rate_limit_exceeded", 429], ["concurrent_idempotent_requests", 409]] as const)("dispatch retries %s with exactly the same key and payload", async (name, status) => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const send = vi.spyOn(mailer, "send");
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date(), random: () => 0 };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    mailer.outcomes.push(providerFailure(name, status, "2"));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect((await db.select().from(mailAttempts))[0].outcome).toBe(name.startsWith("concurrent") ? "unknown" : "failed");
    vi.setSystemTime(new Date(noon.getTime() + 2000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("accepted");
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
    expect(send.mock.calls[0][0].idempotencyKey).toBe(envelope!.id);
    expect(await db.select().from(mailAttempts)).toHaveLength(2);
    expect((await db.select().from(notificationRuntime))[0].pauseReason).toBeNull();
  });
  it("a local NOTIFY configuration failure ends the envelope after one attempt", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    mailer.outcomes.push(new MailFailure("configuration"));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("failed");
    vi.setSystemTime(new Date(noon.getTime() + 4000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("failed");
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect((await db.select().from(notificationDeliveries))[0]).toMatchObject({ state: "failed", attemptCount: 1, retryAt: null });
    expect((await db.select().from(notificationRuntime))[0].pauseReason).toBeNull();
  });
  it.each(["configuration", "payload_mismatch"] as const)("only provider NOTIFY %s pauses the optional sender", async code => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date(), random: () => 0 };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    mailer.outcomes.push(providerFailure(code === "configuration" ? "invalid_api_key" : "invalid_idempotent_request", code === "configuration" ? 401 : 409, null));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe(code === "configuration" ? "pending" : "failed");
    expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ pauseReason: code, pausedUntil: null });
    const fresh = await envelopeFixture(1, "paused-notify@example.com");
    const next = await queueDailyEnvelope({ ...fresh, userId: fresh.owner.id }, deps);
    vi.setSystemTime(new Date(noon.getTime() + 2000));
    expect(await dispatchEnvelope(next!.id, run, deps)).toBe("pending");
    expect(mailer.sent).toHaveLength(0);
  });
  it("a previously accepted attempt cannot become failed when expiry prevents retry", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    const hash = activeRecipientHash(fixture.owner.email);
    await db.insert(mailAttempts).values({ kind: "notification", envelopeId: envelope!.id, recipientHash: hash.hash, hashKeyVersion: hash.version, outcome: "accepted" });
    await db.update(notificationDeliveries).set({ firstAttemptAt: noon, expiresAt: noon }).where(eq(notificationDeliveries.id, envelope!.id));
    expect(["accepted", "unknown"]).toContain(await dispatchEnvelope(envelope!.id, run, deps));
  });
  it("a reused hash-key version mismatch blocks NOTIFY but preserves magic links", async () => {
    const { db, mailer } = await resetApp();
    await deliverMagicLink({ email: "first@example.com", url: "https://example.com/sign-in", token: "synthetic" });
    const original = JSON.parse(process.env.MAIL_HASH_KEY!);
    original.keys[original.active] = "different-shared-key-for-the-same-version-123456";
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify(original));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    await deliverMagicLink({ email: "second@example.com", url: "https://example.com/sign-in", token: "synthetic" });
    expect(mailer.sent.map(m => m.to)).toEqual(["first@example.com", "second@example.com"]);
    expect(await db.select().from(mailAttempts)).toHaveLength(2);
  });
  it("unknown 429 errors are retryable, and concurrent 409 errors are uncertain", () => {
    expect(providerFailure("future_error", 429, null)).toMatchObject({ code: "rate_limit", retryable: true });
    expect(providerFailure("concurrent_idempotent_requests", 409, null).uncertain).toBe(true);
  });
});
