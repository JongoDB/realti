import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { listDevices, signOutDevice, signOutOtherDevices, type Viewer } from "../../lib/account/devices";
import { getDb } from "../../lib/db/client";
import { session } from "../../lib/db/schema";
import { insertUser, resetApp } from "../helpers/db";

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;

const agents = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0",
};

// A session row as Better Auth writes one, last active `updatedAgoMs` ago.
async function addSession(
  userId: string,
  { userAgent = null, updatedAgoMs = 0, expiresInMs = 30 * dayMs }: { userAgent?: string | null; updatedAgoMs?: number; expiresInMs?: number } = {},
) {
  const now = Date.now();
  const id = randomUUID();
  await getDb()
    .insert(session)
    .values({
      id,
      token: randomBytes(32).toString("hex"),
      expiresAt: new Date(now + expiresInMs),
      createdAt: new Date(now - updatedAgoMs),
      updatedAt: new Date(now - updatedAgoMs),
      ipAddress: "203.0.113.9",
      userAgent,
      userId,
    });
  return id;
}

async function sessionIds(userId: string) {
  const rows = await getDb().select({ id: session.id }).from(session).where(eq(session.userId, userId));
  return rows.map((row) => row.id).sort();
}

describe("docs/specs/sign-in-and-account.md: devices", () => {
  let bea: string;
  let pat: string;
  let viewer: Viewer;
  let mac: string;
  let windows: string;

  beforeEach(async () => {
    await resetApp();
    bea = (await insertUser("buyer@example.com")).id;
    pat = (await insertUser("partner@example.com")).id;
    // The current session is the oldest, so it comes first only because it's current.
    const current = await addSession(bea, { userAgent: agents.iphone, updatedAgoMs: 20 * hourMs });
    windows = await addSession(bea, { userAgent: agents.windows, updatedAgoMs: 5 * dayMs });
    mac = await addSession(bea, { userAgent: agents.mac, updatedAgoMs: 3 * hourMs });
    viewer = { userId: bea, sessionId: current };
  });

  it("lists the viewer's sessions, current first and then the most recently active", async () => {
    const devices = await listDevices(viewer);
    expect(devices.map((device) => [device.id, device.label, device.current])).toEqual([
      [viewer.sessionId, "Safari on iPhone", true],
      [mac, "Chrome on Mac", false],
      [windows, "Firefox on Windows", false],
    ]);
    expect(devices[1]?.lastActiveAt.getTime()).toBeLessThan(Date.now() - 2 * hourMs);
    // Rows carry an id, a label, and a time: never the token, the user agent, or the IP address.
    for (const device of devices) expect(Object.keys(device).sort()).toEqual(["current", "id", "label", "lastActiveAt"]);
  });

  it("leaves out expired sessions and other people's", async () => {
    await addSession(bea, { userAgent: agents.mac, expiresInMs: -hourMs });
    await addSession(pat, { userAgent: agents.windows });
    const devices = await listDevices(viewer);
    expect(devices.map((device) => device.id)).toEqual([viewer.sessionId, mac, windows]);
  });

  it("calls a session with no user agent Unknown device", async () => {
    const bare = await addSession(bea, { updatedAgoMs: 6 * dayMs });
    const devices = await listDevices(viewer);
    expect(devices.at(-1)).toMatchObject({ id: bare, label: "Unknown device", current: false });
  });

  it("signs out one of the viewer's other sessions", async () => {
    expect(await signOutDevice(viewer, mac)).toEqual({ ok: true });
    expect(await sessionIds(bea)).toEqual([viewer.sessionId, windows].sort());
    // Already gone.
    expect(await signOutDevice(viewer, mac)).toEqual({ ok: false, code: "not_found" });
  });

  it("won't sign out the current session or another person's", async () => {
    const pats = await addSession(pat, { userAgent: agents.windows });
    expect(await signOutDevice(viewer, viewer.sessionId)).toEqual({ ok: false, code: "not_found" });
    expect(await signOutDevice(viewer, pats)).toEqual({ ok: false, code: "not_found" });
    expect(await signOutDevice(viewer, "no-such-session")).toEqual({ ok: false, code: "not_found" });
    expect(await sessionIds(bea)).toEqual([viewer.sessionId, mac, windows].sort());
    expect(await sessionIds(pat)).toEqual([pats]);
    expect(await signOutDevice(null, mac)).toEqual({ ok: false, code: "unauthenticated" });
  });

  it("signs out every other session and keeps the current one", async () => {
    const pats = await addSession(pat, { userAgent: agents.windows });
    // An expired row goes too, but it was never listed, so it isn't counted.
    await addSession(bea, { userAgent: agents.mac, expiresInMs: -hourMs });
    expect(await signOutOtherDevices(viewer)).toEqual({ ok: true, count: 2 });
    expect(await sessionIds(bea)).toEqual([viewer.sessionId]);
    expect(await sessionIds(pat)).toEqual([pats]);
    expect(await signOutOtherDevices(viewer)).toEqual({ ok: true, count: 0 });
    expect(await signOutOtherDevices(null)).toEqual({ ok: false, code: "unauthenticated" });
  });
});
