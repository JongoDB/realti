vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emailDispatches, mailAttempts, notificationDeliveries, notificationRuntime } from "../../lib/db/schema";
import { MailFailure, providerFailure } from "../../lib/email/failure";
import { getMailer, setMailerForTests } from "../../lib/email/mailer";
import { lockMailRuntime } from "../../lib/email/meter";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { dispatchEnvelope, queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { resetApp } from "../helpers/db";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";

describe("docs/specs/notifications.md — provider-attempt admission", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  it("seven explicitly injected local configuration failures leave no provider reservations or success dispatches", async () => {
    const { db, mailer } = await resetApp();
    mailer.outcomes.push(...Array.from({ length: 7 }, () => new MailFailure("configuration")));
    for (let n = 0; n < 7; n++) await deliverMagicLink({ email: "missing@example.com", url: "https://realti.example/sign-in", token: "synthetic" });
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect(await db.select().from(emailDispatches)).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("a locally raised timeout remains uncertain and charged", async () => {
    const { db, mailer } = await resetApp();
    const failure = new MailFailure("timeout");
    expect(failure.source).toBe("local");
    mailer.outcomes.push(failure);
    await deliverMagicLink({ email: "timeout@example.com", url: "https://realti.example/sign-in", token: "synthetic" });
    expect(await db.select().from(mailAttempts)).toMatchObject([{ kind: "magic_link", outcome: "unknown" }]);
    expect(await db.select().from(emailDispatches)).toHaveLength(0);
  });
  it("core senders emit their email failure without duplicate notification failure events", async () => {
    const { mailer } = await resetApp(); const logs = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    mailer.outcomes.push(new MailFailure("recipient", null, "provider"));
    await deliverMagicLink({ email: "failed@example.com", url: "https://realti.example/sign-in", token: "synthetic" });
    const events = logs.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(events.filter(e => e.event === "email.failed")).toHaveLength(1);
    expect(events.filter(e => e.event.startsWith("notification."))).toHaveLength(0);
  });
  it("a local NOTIFY configuration failure cancels its unused reservation and stays terminal", async () => {
    const { db, mailer } = await resetApp(); const clock = new Date();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime(clock);
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => clock };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id }, deps);
    mailer.outcomes.push(new MailFailure("configuration"));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("failed");
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("failed");
    expect((await db.select().from(notificationDeliveries))[0]).toMatchObject({ state: "failed", retryAt: null });
  });
  it("an in-flight NOTIFY configuration error retains an active quota pause's expiry", async () => {
    const { db } = await resetApp();
    let entered!: () => void; let finish!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const released = new Promise<void>(resolve => { finish = resolve; });
    setMailerForTests({ async send() { entered(); await released; throw providerFailure("invalid_api_key", 401, null); } });
    const sending = getMailer().send({ kind: "security_notice", to: "notice@example.com", subject: "Synthetic", text: "Synthetic" });
    const failed = sending.catch(error => error);
    try {
      await started;
      const expiry = new Date(Date.now() + 31 * 86400000);
      await db.transaction(async tx => { await lockMailRuntime(tx); await tx.update(notificationRuntime).set({ pauseReason: "monthly_quota", pausedUntil: expiry }).where(eq(notificationRuntime.id, 1)); });
      finish();
      expect(await failed).toMatchObject({ code: "configuration", source: "provider" });
      expect((await db.select().from(notificationRuntime))[0]).toMatchObject({ pauseReason: "monthly_quota", pausedUntil: expiry });
    } finally { finish(); await failed; }
  });
});
