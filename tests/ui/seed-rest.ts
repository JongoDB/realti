// Seed helpers for the PR 8 screens (Offers, People, Search settings, Sign in, invite, and "/").
// They build on seedRichHousehold and seedHousehold (tests/ui/session.ts) and leave those as they are.
import { randomBytes, randomUUID } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { invitations, memberships, offerIntents, session, user } from "../../lib/db/schema";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { inviteMember, revokeInvite } from "../../lib/invites";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { sessionCookieName } from "../../lib/session-cookie";
import { authSecret } from "./env.mjs";
import { seedRichHousehold, type SessionCookie } from "./session";

export type RichHousehold = Awaited<ReturnType<typeof seedRichHousehold>>;

// A signed session cookie for a user, as tests/ui/session.ts makes them.
export async function cookieFor(userId: string): Promise<SessionCookie> {
  const now = new Date();
  const token = randomBytes(32).toString("hex");
  await getDb()
    .insert(session)
    .values({
      id: randomUUID(),
      expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      token,
      createdAt: now,
      updatedAt: now,
      userId,
    });
  return { name: sessionCookieName, value: `${token}.${await makeSignature(token, authSecret)}` };
}

export async function addUser(name: string | null, email: string) {
  const id = randomUUID();
  const now = new Date();
  await getDb().insert(user).values({ id, name, email, emailVerified: true, createdAt: now, updatedAt: now });
  return id;
}

function at(iso: string) {
  return new Date(iso);
}

// The rich household with its two requests set to docs/mockups/Offers.dc.html's terms and dates:
// Dogwood sent to Rae on Oct 12 at $505,000, and a Saddle Creek draft at $480,000.
export async function seedOffersMockup() {
  const rich = await seedRichHousehold();
  const year = new Date().getFullYear();
  await getDb()
    .update(offerIntents)
    .set({
      offerPriceCents: 50_500_000,
      inspection: true,
      financing: true,
      appraisal: true,
      saleOfCurrentHome: false,
      note: "Close by Dec 15 if we can. Flexible on move-in date.",
      createdAt: at(`${year}-10-11T15:00:00Z`),
      sentAt: at(`${year}-10-12T15:00:00Z`),
    })
    .where(eq(offerIntents.id, rich.offers.sent));
  await getDb()
    .update(offerIntents)
    .set({
      offerPriceCents: 48_000_000,
      inspection: true,
      financing: false,
      appraisal: false,
      saleOfCurrentHome: true,
      note: null,
      createdAt: at(`${year}-10-10T15:00:00Z`),
    })
    .where(eq(offerIntents.id, rich.offers.draft));
  return rich;
}

// Every request state on one screen: the mockup pair, plus a confirmed one and a withdrawn one.
export async function seedEveryOfferState() {
  const rich = await seedOffersMockup();
  const year = new Date().getFullYear();
  const mail = new MemoryMailer();
  setMailerForTests(mail);
  try {
    const { applyOfferAction } = await import("../../lib/offers/transition");
    const confirmed = await applyOfferAction(rich.users.buyer, rich.searchId, rich.homes.brantley, "create", {
      offerPriceCents: 43_500_000,
      inspection: true,
      appraisal: true,
      contingencyOther: "Well and septic test",
    });
    if (!confirmed.ok) throw new Error(confirmed.code);
    await applyOfferAction(rich.users.buyer, rich.searchId, rich.homes.brantley, "send");
    await applyOfferAction(rich.users.realtor, rich.searchId, rich.homes.brantley, "acknowledge", {});
    const withdrawn = await applyOfferAction(rich.users.buyer, rich.searchId, rich.homes.mill, "create", {
      offerPriceCents: 44_000_000,
    });
    if (!withdrawn.ok) throw new Error(withdrawn.code);
    await applyOfferAction(rich.users.buyer, rich.searchId, rich.homes.mill, "send");
    await applyOfferAction(rich.users.buyer, rich.searchId, rich.homes.mill, "withdraw");
    await getDb()
      .update(offerIntents)
      .set({
        createdAt: at(`${year}-10-08T15:00:00Z`),
        sentAt: at(`${year}-10-09T15:00:00Z`),
        acknowledgedAt: at(`${year}-10-10T15:00:00Z`),
      })
      .where(eq(offerIntents.id, confirmed.offerIntentId ?? ""));
    await getDb()
      .update(offerIntents)
      .set({
        createdAt: at(`${year}-10-01T15:00:00Z`),
        sentAt: at(`${year}-10-02T15:00:00Z`),
        withdrawnAt: at(`${year}-10-04T15:00:00Z`),
      })
      .where(eq(offerIntents.id, withdrawn.offerIntentId ?? ""));
  } finally {
    setMailerForTests(null);
  }
  return rich;
}

// The rich household with no requests at all.
export async function seedNoOffers() {
  const rich = await seedRichHousehold();
  await getDb().delete(offerIntents).where(eq(offerIntents.searchId, rich.searchId));
  return rich;
}

function tokenFrom(mail: MemoryMailer, email: string) {
  const message = [...mail.sent].reverse().find((item) => item.to === email);
  const token = message?.text.match(/\/invite\/([0-9a-f]{64})/)?.[1];
  if (!token) throw new Error(`no invite mail for ${email}`);
  return token;
}

// Invites from Bea's search, made through inviteMember so each has a real token:
// open (Sam, partner), expired (Eve), revoked (Ray), and one Bea's mailer failed to send (Uma).
export async function seedInvites() {
  const rich = await seedRichHousehold();
  const mail = new MemoryMailer();
  setMailerForTests(mail);
  try {
    const invite = async (email: string, role: "partner" | "family" | "realtor") => {
      const result = await inviteMember(rich.users.buyer, rich.searchId, email, role);
      if (!result.ok || !("invitationId" in result) || typeof result.invitationId !== "string") {
        throw new Error(`invite ${email}`);
      }
      return { id: result.invitationId, token: tokenFrom(mail, email) };
    };
    const open = await invite("sam@example.com", "partner");
    const family = await invite("aunt.jo@example.com", "family");
    const expired = await invite("eve@example.com", "realtor");
    await getDb()
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitations.id, expired.id));
    const revoked = await invite("ray@example.com", "partner");
    const revokedResult = await revokeInvite(rich.users.buyer, rich.searchId, revoked.id);
    if (!revokedResult.ok) throw new Error("revoke");
    mail.failNext = true;
    const undelivered = await inviteMember(rich.users.buyer, rich.searchId, "uma@example.com", "family");
    if (!undelivered.ok || !("emailDelivered" in undelivered) || undelivered.emailDelivered) {
      throw new Error("undelivered invite");
    }
    // Sam already has an account under another address, for the mismatch state.
    const other = await addUser("Sam Other", "sam.other@example.com");
    const samUser = await addUser("Sam", "sam@example.com");
    return {
      ...rich,
      invites: { open, family, expired, revoked },
      extra: {
        mismatch: await cookieFor(other),
        sam: await cookieFor(samUser),
        samUserId: samUser,
      },
    };
  } finally {
    setMailerForTests(null);
  }
}

// "/" for someone in more than one search: Bea owns Lake Norman, and is Pat's partner on a
// second search. Rae, a realtor in both, owns no search, so she also gets the create form.
export async function seedSwitcher() {
  const rich = await seedRichHousehold();
  const second = await createSearch(rich.users.partner, "Asheville cabins");
  if (!second.ok) throw new Error(second.code);
  await getDb().insert(memberships).values([
    { searchId: second.searchId, userId: rich.users.buyer, role: "partner" },
    { searchId: second.searchId, userId: rich.users.realtor, role: "realtor" },
  ]);
  const saved = await saveHome(rich.users.partner, second.searchId, {
    url: "https://www.redfin.com/NC/Asheville/12-Laurel-Ridge-Rd-28804/home/11223344",
    facts: { addressLine: "12 Laurel Ridge Rd", city: "Asheville", state: "NC", priceCents: 62_500_000 },
  });
  if (!saved.ok) throw new Error(saved.code);
  const newcomer = await addUser("Nia", "nia@example.com");
  return {
    ...rich,
    second: { searchId: second.searchId, homeId: saved.homeId },
    extra: { newcomer: await cookieFor(newcomer) },
  };
}

// Counts rows for assertions without importing the schema in each spec.
export async function countRows(table: "memberships_active" | "invitations_pending", searchId: string) {
  const query =
    table === "memberships_active"
      ? sql`select count(*)::int as n from memberships where search_id = ${searchId}::uuid and removed_at is null`
      : sql`select count(*)::int as n from invitations where search_id = ${searchId}::uuid and accepted_at is null and revoked_at is null`;
  const result = (await getDb().execute(query)) as unknown as { rows?: Array<{ n: number }> } | Array<{ n: number }>;
  const rows = Array.isArray(result) ? result : (result.rows ?? []);
  return Number(rows[0]?.n ?? 0);
}
