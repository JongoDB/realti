import { randomBytes, randomUUID } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships, session, user } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { sessionCookieName } from "../../lib/session-cookie";
import { authSecret, databaseUrl } from "./env.mjs";

process.env.DATABASE_URL ??= databaseUrl;
process.env.AUTH_SECRET ??= authSecret;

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

export async function seedBuyerSession() {
  const db = getDb();
  await db.execute(
    sql`truncate table offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes, criteria, email_dispatches, invitations, memberships, searches, session, account, verification, "user" cascade`,
  );
  const now = new Date();
  const buyerId = randomUUID();
  const partnerId = randomUUID();
  const realtorId = randomUUID();
  await db.insert(user).values([
    { id: buyerId, name: "Bea", email: "buyer@example.com", emailVerified: true, createdAt: now, updatedAt: now },
    { id: partnerId, name: "Pat", email: "partner@example.com", emailVerified: true, createdAt: now, updatedAt: now },
    { id: realtorId, name: "Rae", email: "realtor@example.com", emailVerified: true, createdAt: now, updatedAt: now },
  ]);
  const buyerToken = await insertSession(buyerId);
  await insertSession(partnerId);
  await insertSession(realtorId);
  const created = await createSearch(buyerId, "Mobile detail");
  if (!created.ok) throw new Error(created.code);
  await db.insert(memberships).values([
    { searchId: created.searchId, userId: partnerId, role: "partner" },
    { searchId: created.searchId, userId: realtorId, role: "realtor" },
  ]);
  const saved = await saveHome(buyerId, created.searchId, {
    url: "https://example.com/listing/mobile-detail",
  });
  if (!saved.ok) throw new Error(saved.code);
  const signature = await makeSignature(buyerToken, authSecret);
  return {
    searchId: created.searchId,
    homeId: saved.homeId,
    cookieName: sessionCookieName,
    cookieValue: `${buyerToken}.${signature}`,
  };
}
