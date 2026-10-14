// Seed for the Account page (docs/specs/sign-in-and-account.md § Account page): seedHousehold
// (tests/ui/session.ts), with Bea signed in on three devices.
import { randomBytes, randomUUID } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { session, user } from "../../lib/db/schema";
import { sessionCookieName } from "../../lib/session-cookie";
import { authSecret } from "./env.mjs";
import { seedHousehold, type SessionCookie } from "./session";

export const userAgents = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0",
} as const;

const minuteMs = 60 * 1000;
const dayMs = 24 * 60 * minuteMs;

// A signed-in device: a session row with a user agent, last active `activeAgoMs` ago, and the
// cookie that browser holds.
async function deviceSession(userId: string, userAgent: string, activeAgoMs: number): Promise<SessionCookie> {
  const now = Date.now();
  const token = randomBytes(32).toString("hex");
  await getDb()
    .insert(session)
    .values({
      id: randomUUID(),
      expiresAt: new Date(now + 30 * dayMs),
      token,
      createdAt: new Date(now - activeAgoMs),
      updatedAt: new Date(now - activeAgoMs),
      ipAddress: "203.0.113.9",
      userAgent,
      userId,
    });
  return { name: sessionCookieName, value: `${token}.${await makeSignature(token, authSecret)}` };
}

async function userId(email: string) {
  const [row] = await getDb().select({ id: user.id }).from(user).where(eq(user.email, email));
  if (!row) throw new Error(`no user ${email}`);
  return row.id;
}

// Bea is on Safari on iPhone (this device), Chrome on Mac (active 40 minutes ago), and Firefox on
// Windows (5 days ago). An expired session is left out of the list, and her household's
// sessions are someone else's. `named: false` clears her display name.
export async function seedAccount({ named = true }: { named?: boolean } = {}) {
  const household = await seedHousehold();
  const bea = await userId("buyer@example.com");
  // seedHousehold signs Bea in once, with no user agent: that session is this device.
  await getDb().delete(session).where(eq(session.userId, bea));
  const current = await deviceSession(bea, userAgents.iphone, 0);
  const mac = await deviceSession(bea, userAgents.mac, 40 * minuteMs);
  const windows = await deviceSession(bea, userAgents.windows, 5 * dayMs);
  const expired = await deviceSession(bea, userAgents.mac, 40 * dayMs);
  await getDb()
    .update(session)
    .set({ expiresAt: new Date(Date.now() - dayMs) })
    .where(eq(session.token, expired.value.slice(0, expired.value.indexOf("."))));
  if (!named) await getDb().update(user).set({ name: null }).where(eq(user.id, bea));
  return { ...household, bea, devices: { current, mac, windows } };
}

// How many unexpired sessions a user has.
export async function countSessions(id: string) {
  const rows = await getDb().select({ expiresAt: session.expiresAt }).from(session).where(eq(session.userId, id));
  return rows.filter((row) => row.expiresAt.getTime() > Date.now()).length;
}

// Clears a user's display name, as Save name with a blank field does.
export async function clearName(email: string) {
  await getDb().update(user).set({ name: null }).where(eq(user.email, email));
}
