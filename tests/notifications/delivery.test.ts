vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMailer } from "../../lib/email/mailer";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { inviteMember } from "../../lib/invites";
import { applyOfferAction } from "../../lib/offers/transition";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, prepareTestDb, resetApp } from "../helpers/db";
import { mailAttempts, memberships, mailSuppressions, notificationDeliveries, notificationOpportunities, steps } from "../../lib/db/schema";
import { activeRecipientHash } from "../../lib/email/keys";
import { queueDailyEnvelope, dispatchEnvelope, claimNotificationRun } from "../../lib/notifications/envelopes";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";
import { providerFailure } from "../../lib/email/failure";
import { savePreferences } from "../../lib/notifications/preferences";

const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await prepareTestDb(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(noon); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("magic links, invitations, offers and daily envelopes share budgets and suppression across environments", async () => {
    const { db, mailer } = await resetApp();
    const hash = activeRecipientHash("prior-usage@example.com");
    await db.insert(mailAttempts).values(Array.from({ length: 96 }, () => ({ kind: "magic_link", recipientHash: hash.hash, hashKeyVersion: hash.version, outcome: "accepted" })));
    const buyer = await insertUser("buyer@example.com");
    const search = await createSearch(buyer.id, "Private household");
    if (!search.ok) throw new Error("fixture search");
    vi.stubEnv("VERCEL_ENV", "preview");
    await deliverMagicLink({ email: buyer.email, url: "https://example.com/sign-in", token: "synthetic" });
    expect(await inviteMember(buyer.id, search.searchId, "agent@example.com", "realtor")).toMatchObject({ emailDelivered: true });
    const agent = await insertUser("agent@example.com");
    await db.insert(memberships).values({ searchId: search.searchId, userId: agent.id, role: "realtor" });
    const saved = await saveHome(buyer.id, search.searchId, { url: "https://example.com/listing", facts: { city: "Test", state: "PA" } });
    if (!saved.ok) throw new Error("fixture home");
    const offer = await applyOfferAction(buyer.id, search.searchId, saved.homeId, "create", { offerPriceCents: 100_000, inspection: false, financing: false, appraisal: false, saleOfCurrentHome: false, contingencyOther: null, note: null });
    if (!offer.ok || !offer.offerIntentId) throw new Error("fixture offer");
    expect(await applyOfferAction(buyer.id, search.searchId, saved.homeId, "send")).toMatchObject({ ok: true, emailDelivered: true });
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret");
    vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    expect(envelope).not.toBeNull();
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("accepted");
    expect(mailer.sent[3].text).toContain("Due today in your Plan: 3 steps");
    expect(mailer.sent[3].text).not.toContain("PRIVATE-");
    vi.stubEnv("VERCEL_ENV", "preview");
    await expect(getMailer().send({ to: "other@example.com", subject: "Sign in to Realti", text: "synthetic" })).rejects.toThrow();
    expect(mailer.sent).toHaveLength(4);
    await db.delete(mailAttempts).where(eq(mailAttempts.recipientHash, hash.hash));
    const pending = await envelopeFixture(1, "suppressed-daily@example.com");
    const pendingEnvelope = await queueDailyEnvelope({ ...pending, userId: pending.owner.id }, deps);
    for (const address of [buyer.email, agent.email, "blocked-invite@example.com", pending.owner.email]) {
      const blocked = activeRecipientHash(address);
      await db.insert(mailSuppressions).values({ recipientHash: blocked.hash, hashKeyVersion: blocked.version, reason: "complained" });
    }
    await deliverMagicLink({ email: buyer.email, url: "https://example.com/sign-in", token: "synthetic" });
    expect(await inviteMember(buyer.id, search.searchId, "blocked-invite@example.com", "family")).toMatchObject({ ok: true, emailDelivered: false });
    expect(await applyOfferAction(buyer.id, search.searchId, saved.homeId, "withdraw")).toMatchObject({ ok: true, status: "withdrawn", emailDelivered: false });
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await dispatchEnvelope(pendingEnvelope!.id, run, deps)).toBe("skipped");
    expect(mailer.sent).toHaveLength(4);
    expect(await db.select().from(mailAttempts)).toHaveLength(4);
  });

  it.each([
    ["daily_quota_exceeded", 429, "daily_quota", false], ["monthly_quota_exceeded", 429, "monthly_quota", false],
    ["concurrent_idempotent_requests", 409, "concurrent", true], ["rate_limit_exceeded", 429, "rate_limit", true],
    ["invalid_idempotent_request", 409, "payload_mismatch", false],
  ])("distinguishes provider %s from retryable conflicts and limits", (name, status, code, retryable) => {
    expect(providerFailure(name as string, status as number, "4")).toMatchObject({ code, retryable, retryAfterMs: 4000 });
  });
  it("freezes an unknown envelope's payload and key, bounds retries, and never charges an envelope twice for an attempt", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date(), random: () => 0 };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    mailer.outcomes.push("unknown");
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
    const signing = JSON.parse(process.env.MAIL_UNSUBSCRIBE_KEY!);
    signing.active = "rotated"; signing.keys.rotated = "rotated-synthetic-unsubscribe-key-123456789";
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify(signing));
    vi.setSystemTime(new Date(noon.getTime() + 1000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("accepted");
    expect(mailer.sent).toHaveLength(1);
    expect(await db.select().from(mailAttempts)).toHaveLength(2);
  });
  it("retains the six-envelope recipient ceiling after a search or account erases delivery correlation", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(); const run = await selectedRuntime();
    const hash = activeRecipientHash(fixture.owner.email);
    await db.insert(mailAttempts).values(Array.from({ length: 6 }, () => ({ kind: "notification", recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: new Date() })));
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect(mailer.sent).toHaveLength(0);
    expect(await db.select().from(mailAttempts)).toHaveLength(6);
  });
  it("suppression and opt-out reauthorize a queued envelope before HTTP", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(); const run = await selectedRuntime();
    const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    const hash = activeRecipientHash(fixture.owner.email);
    await db.insert(mailSuppressions).values({ recipientHash: hash.hash, hashKeyVersion: hash.version, reason: "complained" });
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("skipped");
    expect((await db.select().from(notificationDeliveries))[0].reason).toBe("suppressed");
    expect(mailer.sent).toHaveLength(0);
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });
  it("SDK fetch failures are uncertain and retryable even when no HTTP status is available", () => {
    expect(providerFailure("application_error", null, null)).toMatchObject({ code: "transport", uncertain: true, retryable: true });
  });
  it("refreshes unattempted eligibility evidence without creating another opportunity identity", async () => {
    const { db, mailer } = await resetApp();
    const fixture = await envelopeFixture(1); const deps = { evaluate: fakeEligibility(), transport: mailer, now: () => new Date() };
    const first = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    await db.update(steps).set({ status: "in_progress" }).where(eq(steps.id, fixture.opportunities[0].stepId));
    const [step] = await db.select().from(steps);
    fixture.opportunities[0].fingerprint = createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex");
    const refreshed = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    expect(refreshed?.id).toBe(first!.id);
    expect((await db.select().from(notificationOpportunities))[0].fingerprint).toBe(fixture.opportunities[0].fingerprint);
    expect(await db.select().from(notificationOpportunities)).toHaveLength(1);
  });
  it("releases an unattempted still-current digest when its reminder sibling expires", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com"); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Synthetic business mailbox");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    await savePreferences(fixture.owner.id, fixture.searchId, { reminders: true, digest: true, copies: false });
    const windowEnd = new Date(noon); windowEnd.setUTCDate(windowEnd.getUTCDate() - (windowEnd.getUTCDay() + 6) % 7); windowEnd.setUTCHours(11, 45, 0, 0);
    const windowStart = new Date(windowEnd.getTime() - 7 * 86400000);
    const digest = { kind: "digest", windowStart, windowEnd, reportingFrom: windowStart, expiresAt: new Date(windowEnd.getTime() + 7 * 86400000), fingerprint: "d".repeat(64) };
    fixture.opportunities[0].expiresAt = new Date(Date.now() + 1000);
    const evaluateReminder = fakeEligibility();
    const deps = { transport: mailer, now: () => new Date(), evaluate: async (...args: Parameters<typeof evaluateReminder>) => args[1].kind === "digest" ? { fingerprint: digest.fingerprint, digestCounts: { homes: 1, votes: 0, comments: 0, steps: 0, dates: 0, warnings: 0 } } : evaluateReminder(...args) };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn, opportunities: [...fixture.opportunities, digest] }, deps);
    vi.setSystemTime(new Date(noon.getTime() + 1000));
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("skipped");
    expect(mailer.sent).toHaveLength(0);
    const moved = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: new Date(noon.getTime() + 86400000).toISOString().slice(0, 10), opportunities: [digest] }, deps);
    expect(moved).not.toBeNull();
    expect(moved?.digest).toBe(true);
    expect((await db.select().from(notificationOpportunities).where(eq(notificationOpportunities.kind, "digest")))[0].attemptedAt).toBeNull();
  });
  it("keeps an uncertain handed-off envelope unknown when expiry prevents another attempt", async () => {
    const { db, mailer } = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const fixture = await envelopeFixture(1); const run = await selectedRuntime();
    const deps = { transport: mailer, now: () => new Date(), evaluate: fakeEligibility() };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    mailer.outcomes.push("unknown");
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    vi.setSystemTime(fixture.opportunities[0].expiresAt);
    const nextRun = await claimNotificationRun(deps);
    expect(nextRun).not.toBeNull();
    expect(await dispatchEnvelope(envelope!.id, nextRun!, deps)).toBe("unknown");
    expect((await db.select().from(notificationOpportunities))[0].state).toBe("unknown");
    expect(mailer.sent).toHaveLength(1);
  });
});
