import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMailer } from "../../lib/email/mailer";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { inviteMember } from "../../lib/invites";
import { applyOfferAction } from "../../lib/offers/transition";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, prepareTestDb, resetApp } from "../helpers/db";
import { mailAttempts, memberships, mailSuppressions, notificationDeliveries } from "../../lib/db/schema";
import { activeRecipientHash } from "../../lib/email/keys";
import { queueDailyEnvelope, dispatchEnvelope } from "../../lib/notifications/envelopes";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";
import { providerFailure } from "../../lib/email/failure";

describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await prepareTestDb(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-12T12:00:00Z")); });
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
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: "2026-11-12" }, deps);
    expect(envelope).not.toBeNull();
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("accepted");
    expect(mailer.sent[3].text).toContain("Due today in your Plan: 3 steps");
    expect(mailer.sent[3].text).not.toContain("PRIVATE-");
    vi.stubEnv("VERCEL_ENV", "preview");
    await expect(getMailer().send({ to: "other@example.com", subject: "Sign in to Realti", text: "synthetic" })).rejects.toThrow();
    expect(mailer.sent).toHaveLength(4);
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
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: "2026-11-12" }, deps);
    mailer.outcomes.push("unknown");
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
    vi.setSystemTime(new Date("2026-11-12T12:00:01Z"));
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
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: "2026-11-12" }, deps);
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
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: "2026-11-12" }, deps);
    const hash = activeRecipientHash(fixture.owner.email);
    await db.insert(mailSuppressions).values({ recipientHash: hash.hash, hashKeyVersion: hash.version, reason: "complained" });
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("skipped");
    expect((await db.select().from(notificationDeliveries))[0].reason).toBe("suppressed");
    expect(mailer.sent).toHaveLength(0);
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });
});
