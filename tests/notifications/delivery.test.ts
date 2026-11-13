import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMailer } from "../../lib/email/mailer";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { inviteMember } from "../../lib/invites";
import { applyOfferAction } from "../../lib/offers/transition";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { memberships } from "../../lib/db/schema";

describe("docs/specs/notifications.md", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-12T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("magic links, invitations, offers and daily envelopes share budgets and suppression across environments", async () => {
    const { db, mailer } = await resetApp();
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
    // Exercise the common transport boundary; the envelope tests below will also
    // exercise grouping and its stricter optional-mail ceilings.
    while (mailer.sent.length < 100) {
      await getMailer().send({ to: "recipient@example.com", subject: "Realti: Plan reminders", text: "Due today in your Plan: 3 steps" });
    }
    vi.stubEnv("VERCEL_ENV", "preview");
    await expect(getMailer().send({ to: "other@example.com", subject: "Sign in to Realti", text: "synthetic" })).rejects.toThrow();
    expect(mailer.sent).toHaveLength(100);
  });
});
