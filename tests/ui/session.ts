import { randomBytes, randomUUID } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships, session, user } from "../../lib/db/schema";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { saveHome } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { sessionCookieName } from "../../lib/session-cookie";
import { authSecret, databaseUrl } from "./env.mjs";

process.env.DATABASE_URL ??= databaseUrl;
process.env.AUTH_SECRET ??= authSecret;

export type SessionCookie = { name: string; value: string };

async function insertSession(userId: string) {
  const now = new Date();
  const token = randomBytes(32).toString("hex");
  await getDb().insert(session).values({
    id: randomUUID(),
    expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    token,
    createdAt: now,
    updatedAt: now,
    userId,
  });
  return token;
}

// Better Auth reads the session cookie as "<token>.<HMAC of the token>".
async function sessionCookie(userId: string): Promise<SessionCookie> {
  const token = await insertSession(userId);
  return { name: sessionCookieName, value: `${token}.${await makeSignature(token, authSecret)}` };
}

async function resetTables() {
  await getDb().execute(
    sql`truncate table offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes, criteria, email_dispatches, invitations, memberships, searches, session, account, verification, "user" cascade`,
  );
}

async function insertUsers(people: Array<{ name: string; email: string }>) {
  const now = new Date();
  const rows = people.map((person) => ({ id: randomUUID(), ...person, emailVerified: true, createdAt: now, updatedAt: now }));
  await getDb().insert(user).values(rows);
  return rows.map((row) => row.id);
}

export async function seedBuyerSession() {
  await resetTables();
  const [buyerId, partnerId, realtorId] = await insertUsers([
    { name: "Bea", email: "buyer@example.com" },
    { name: "Pat", email: "partner@example.com" },
    { name: "Rae", email: "realtor@example.com" },
  ]);
  const buyer = await sessionCookie(buyerId);
  await insertSession(partnerId);
  await insertSession(realtorId);
  const created = await createSearch(buyerId, "Mobile detail");
  if (!created.ok) throw new Error(created.code);
  await getDb().insert(memberships).values([
    { searchId: created.searchId, userId: partnerId, role: "partner" },
    { searchId: created.searchId, userId: realtorId, role: "realtor" },
  ]);
  const saved = await saveHome(buyerId, created.searchId, {
    url: "https://example.com/listing/mobile-detail",
  });
  if (!saved.ok) throw new Error(saved.code);
  return {
    searchId: created.searchId,
    homeId: saved.homeId,
    cookieName: buyer.name,
    cookieValue: buyer.value,
  };
}

// Bea (buyer) owns "Lake Norman search" with Pat (partner), Gran (family), and Rae (realtor).
// One saved home has an offer request sent to Rae, so her Offers tab shows 1 waiting.
export async function seedHousehold() {
  await resetTables();
  const [buyerId, partnerId, familyId, realtorId] = await insertUsers([
    { name: "Bea", email: "buyer@example.com" },
    { name: "Pat", email: "partner@example.com" },
    { name: "Gran", email: "family@example.com" },
    { name: "Rae", email: "realtor@example.com" },
  ]);
  const created = await createSearch(buyerId, "Lake Norman search");
  if (!created.ok) throw new Error(created.code);
  const { searchId } = created;
  await getDb().insert(memberships).values([
    { searchId, userId: partnerId, role: "partner" },
    { searchId, userId: familyId, role: "family" },
    { searchId, userId: realtorId, role: "realtor" },
  ]);
  const saved = await saveHome(buyerId, searchId, { url: "https://example.com/listing/lake-norman" });
  if (!saved.ok) throw new Error(saved.code);
  const { homeId } = saved;

  // Sending emails the realtor; keep that mail in memory instead of reaching Resend.
  setMailerForTests(new MemoryMailer());
  try {
    const draft = await applyOfferAction(buyerId, searchId, homeId, "create", {
      offerPriceCents: 45_000_000,
      inspection: true,
      financing: true,
      appraisal: true,
      saleOfCurrentHome: false,
    });
    if (!draft.ok) throw new Error(draft.code);
    const sent = await applyOfferAction(buyerId, searchId, homeId, "send");
    if (!sent.ok) throw new Error(sent.code);
  } finally {
    setMailerForTests(null);
  }

  return {
    searchId,
    homeId,
    cookies: {
      buyer: await sessionCookie(buyerId),
      partner: await sessionCookie(partnerId),
      family: await sessionCookie(familyId),
      realtor: await sessionCookie(realtorId),
    },
  };
}
