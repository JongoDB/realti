import { createHash } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/native/handoff/route";
import { getAuth } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { session, verification } from "../../lib/db/schema";
import { storeSignInCode } from "../../lib/sign-in-code";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";
const day = 86400_000;
function request(method: string, cookie = "", to = "/account", token?: string) {
  return new Request(`${origin}/api/native/handoff?${new URLSearchParams({ to })}`, { method, headers: {
    "X-Realti-App": "0.2.0/1", cookie, ...(token ? { "X-Realti-Handoff": token } : {}),
  } });
}
async function signIn() {
  await storeSignInCode(getDb(), "bea@example.com", "482913");
  const response = await getAuth().api.signInEmailOTP({ body: { email: "bea@example.com", otp: "482913" }, headers: new Headers({ origin }), returnHeaders: true });
  return response.headers.getSetCookie().find(c => c.startsWith("better-auth.session_token="))!.split(";")[0]!;
}
describe("docs/specs/native-apps.md", () => {
  beforeEach(async () => { await resetApp(); });
  afterEach(() => { vi.useRealTimers(); });
  it("re-sets the app cookie with the remaining session lifetime after daily web use", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const cookie = await signIn();
    for (let d = 1; d <= 35; d++) {
      vi.setSystemTime(start + d * day);
      await getAuth().api.getSession({ headers: new Headers({ cookie }) });
    }
    vi.setSystemTime(start + 35 * day + 3600_000);
    const response = await POST(request("POST", cookie));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [row] = await getDb().select().from(session);
    const remaining = Math.floor((row!.expiresAt.getTime() - Date.now()) / 1000);
    expect(remaining).toBe(30 * 86400 - 3600);
    expect(response.headers.getSetCookie()).toContainEqual(expect.stringContaining(`Max-Age=${remaining}`));
    const { token } = await response.json();
    const [stored] = await getDb().select().from(verification).where(like(verification.identifier, "one-time-token:%"));
    expect(stored!.identifier).not.toContain(token);
    expect(stored!.identifier).toBe(`one-time-token:${createHash("sha256").update(token).digest("base64url")}`);
    expect(stored!.expiresAt.getTime() - Date.now()).toBe(60000);
    const handed = await GET(request("GET", "", "/account", token));
    expect(handed.status).toBe(303);
    expect(handed.headers.get("location")).toBe("/account");
    expect(handed.headers.getSetCookie().join()).toContain(cookie);
    const again = await GET(request("GET", "", "/account", token));
    expect(again.headers.get("location")).toBe("/login?callbackUrl=%2Faccount");
    expect(await getDb().select().from(session)).toHaveLength(1);
  });
  it("caps the web view cookie at the session row's remaining lifetime", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookie = await signIn();
    const { token } = await (await POST(request("POST", cookie))).json();
    vi.setSystemTime(Date.now() + 10_000);
    const [row] = await getDb().select().from(session);
    const response = await GET(request("GET", "", "/account", token));
    expect(response.status).toBe(303);
    const cookies = response.headers.getSetCookie().filter(c => c.startsWith("better-auth.session_token="));
    expect(cookies.length).toBeGreaterThan(0);
    for (const value of cookies) expect(value).toContain(`Max-Age=${Math.floor((row!.expiresAt.getTime() - Date.now()) / 1000)}`);
  });

  it("sets no session cookie when a session expires before the handoff token", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookie = await signIn();
    const { token } = await (await POST(request("POST", cookie))).json();
    const [row] = await getDb().select().from(session);
    await getDb().update(session).set({ expiresAt: new Date(Date.now() + 10_000) }).where(eq(session.id, row!.id));
    vi.setSystemTime(Date.now() + 11_000);
    const response = await GET(request("GET", "", "/account", token));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login?callbackUrl=%2Faccount");
    expect(response.headers.getSetCookie().join()).not.toContain("session_token=");
    // Exercise the auth response too: nextCookies reads these headers even when
    // auth.api throws, so discarding them only in the route is insufficient.
    const another = await signIn();
    const { token: expired } = await (await POST(request("POST", another))).json();
    await getDb().update(session).set({ expiresAt: new Date(Date.now() - 1) });
    const refused = await getAuth().api.verifyOneTimeToken({ body: { token: expired }, headers: new Headers(), asResponse: true });
    expect(refused.status).toBe(400);
    expect(refused.headers.getSetCookie().join()).not.toContain("session_token=");
  });

  it("refuses missing sessions and safely redirects missing, expired and revoked handoffs", async () => {
    expect((await POST(request("POST"))).status).toBe(401);
    for (const to of ["realti://bad", "//evil.example", "/%2f%2fevil.example", "/account"]) {
      const response = await GET(request("GET", "", to));
      expect(response.headers.get("location")).toBe(`/login?callbackUrl=${encodeURIComponent(to === "/account" ? to : "/")}`);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const cookie = await signIn();
    const { token } = await (await POST(request("POST", cookie))).json();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61000);
    expect((await GET(request("GET", "", "/", token))).headers.get("location")).toBe("/login?callbackUrl=%2F");
    const { token: revoked } = await (await POST(request("POST", cookie))).json();
    const [row] = await getDb().select().from(session);
    await getDb().delete(session).where(eq(session.id, row!.id));
    expect((await GET(request("GET", "", "/", revoked))).headers.get("location")).toBe("/login?callbackUrl=%2F");
  });
});
