import { and, desc, eq, gt, ne } from "drizzle-orm";
import { getDb } from "../db/client";
import { session } from "../db/schema";
import { deviceLabel } from "./device-label";

// The Account page's Devices (docs/specs/sign-in-and-account.md § Account page › Devices). Realti
// reads and deletes the session rows itself: Better Auth's listSessions wants a sign-in from the
// last 24 hours, and its revokeSession takes the session token. Rows are addressed by session id;
// the token, IP address, and user agent stay on the server.

// Who is asking: the signed-in user and the session their request came with.
export type Viewer = { userId: string; sessionId: string };

export type Device = { id: string; label: string; current: boolean; lastActiveAt: Date };

// The viewer's unexpired sessions: the current one first, then the most recently active.
export async function listDevices(viewer: Viewer, now: Date = new Date()): Promise<Device[]> {
  const rows = await getDb()
    .select({ id: session.id, userAgent: session.userAgent, updatedAt: session.updatedAt })
    .from(session)
    .where(and(eq(session.userId, viewer.userId), gt(session.expiresAt, now)))
    .orderBy(desc(session.updatedAt), session.id);
  const devices = rows.map((row) => ({
    id: row.id,
    label: deviceLabel(row.userAgent),
    current: row.id === viewer.sessionId,
    lastActiveAt: row.updatedAt,
  }));
  return [...devices.filter((device) => device.current), ...devices.filter((device) => !device.current)];
}

// Deletes one of the viewer's other sessions. The current session, someone else's, and one that
// is already gone all read as not_found.
export async function signOutDevice(viewer: Viewer | null, sessionId: string) {
  if (!viewer) return { ok: false as const, code: "unauthenticated" as const };
  const deleted = await getDb()
    .delete(session)
    .where(and(eq(session.id, sessionId), eq(session.userId, viewer.userId), ne(session.id, viewer.sessionId)))
    .returning({ id: session.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const, code: "not_found" as const };
}

// Deletes every session of the viewer's but the current one. count is how many of them the
// Devices list showed: expired rows go too, but they were never listed.
export async function signOutOtherDevices(viewer: Viewer | null, now: Date = new Date()) {
  if (!viewer) return { ok: false as const, code: "unauthenticated" as const };
  const deleted = await getDb()
    .delete(session)
    .where(and(eq(session.userId, viewer.userId), ne(session.id, viewer.sessionId)))
    .returning({ expiresAt: session.expiresAt });
  return { ok: true as const, count: deleted.filter((row) => row.expiresAt > now).length };
}
