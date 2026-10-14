import type { passkey } from "@better-auth/passkey";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getAuth, isFreshSession, passkeyRelyingParty, requestMagicLink, resetAuthForTests } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { verification } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { storeSignInCode } from "../../lib/sign-in-code";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";

type Plugin = { id: string; options?: unknown; schema?: unknown };

function plugin(id: string): Plugin {
  const found = (getAuth().options.plugins as Plugin[] | undefined)?.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no ${id} plugin`);
  return found;
}

function passkeyOptions() {
  return plugin("passkey").options as Parameters<typeof passkey>[0];
}

// The Set-Cookie lines a direct auth.api call answered with.
function setCookies(headers: Headers) {
  return headers.getSetCookie();
}

describe("docs/specs/sign-in-and-account.md: passkey and last-login configuration", () => {
  let mailer: MemoryMailer;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
  });

  afterEach(() => {
    process.env.BETTER_AUTH_URL = origin;
    resetAuthForTests();
  });

  it("orders the plugins magicLink, emailOTP, passkey, lastLoginMethod, then nextCookies", () => {
    expect(getAuth().options.plugins?.map((candidate) => candidate.id)).toEqual([
      "magic-link",
      "email-otp",
      "passkey",
      "last-login-method",
      "next-cookies",
    ]);
    expect(getAuth().options.session?.freshAge).toBe(60 * 60 * 24);
  });

  it("binds passkeys to BETTER_AUTH_URL's host and pins the origin", () => {
    expect(passkeyOptions()).toMatchObject({ rpID: "localhost", rpName: "Realti", origin });
    expect(passkeyRelyingParty("https://realti-beta.jondevs.com")).toEqual({
      rpID: "realti-beta.jondevs.com",
      origin: "https://realti-beta.jondevs.com",
    });
    expect(passkeyRelyingParty("http://localhost:3420/")).toEqual({ rpID: "localhost", origin: "http://localhost:3420" });

    process.env.BETTER_AUTH_URL = "https://realti.jondevs.com";
    resetAuthForTests();
    expect(passkeyOptions()).toMatchObject({ rpID: "realti.jondevs.com", origin: "https://realti.jondevs.com" });
  });

  it("uses localhost when BETTER_AUTH_URL is unset", () => {
    expect(passkeyRelyingParty(undefined)).toEqual({ rpID: "localhost", origin: "http://localhost:3000" });
    expect(passkeyRelyingParty("")).toEqual({ rpID: "localhost", origin: "http://localhost:3000" });
    delete process.env.BETTER_AUTH_URL;
    resetAuthForTests();
    expect(passkeyOptions()).toMatchObject({ rpID: "localhost", origin: "http://localhost:3000" });
  });

  it("keeps the last login method in its default cookie only", () => {
    const lastLogin = plugin("last-login-method");
    expect(lastLogin.options).toBeUndefined();
    // No database column: storeInDatabase is off.
    expect(lastLogin.schema).toBeUndefined();
  });

  it("calls a session fresh for 24 hours after it was created", () => {
    const now = new Date("2026-10-14T12:00:00Z");
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);
    expect(isFreshSession(hoursAgo(0), now)).toBe(true);
    expect(isFreshSession(hoursAgo(23.99), now)).toBe(true);
    expect(isFreshSession(hoursAgo(24), now)).toBe(false);
    expect(isFreshSession(hoursAgo(25), now)).toBe(false);
  });

  it("sets better-auth.last_used_login_method to email-otp when a code signs in", async () => {
    await storeSignInCode(getDb(), "bea@example.com", "482913");
    const signedIn = (await getAuth().api.signInEmailOTP({
      body: { email: "bea@example.com", otp: "482913" },
      headers: new Headers({ origin }),
      returnHeaders: true,
    })) as { headers: Headers };
    const cookies = setCookies(signedIn.headers);
    expect(cookies).toContainEqual(expect.stringMatching(/^better-auth\.session_token=/));
    const lastLogin = cookies.find((cookie) => cookie.startsWith("better-auth.last_used_login_method="));
    expect(lastLogin).toMatch(/^better-auth\.last_used_login_method=email-otp;/);
    // Readable by the page, which offers a passkey after an email sign-in.
    expect(lastLogin).not.toMatch(/HttpOnly/i);
    expect(lastLogin).toMatch(/Max-Age=2592000/);
  });

  it("sets it to magic-link when a link signs in, and not when nothing signs in", async () => {
    await requestMagicLink({ email: "bea@example.com", origin, callbackUrl: "/" });
    const link = new URL(mailer.sent[0]?.text.match(/https?:\/\/\S+/)?.[0] ?? "");
    const verified = (await getAuth().api.magicLinkVerify({
      query: { token: link.searchParams.get("token") ?? "" },
      headers: new Headers({ origin }),
      returnHeaders: true,
    } as never)) as { headers: Headers };
    expect(setCookies(verified.headers)).toContainEqual(expect.stringMatching(/^better-auth\.last_used_login_method=magic-link;/));

    // A wrong code signs nobody in, so the cookie stays as it was.
    await storeSignInCode(getDb(), "pat@example.com", "482913");
    const refused = (await getAuth()
      .api.signInEmailOTP({
        body: { email: "pat@example.com", otp: "000000" },
        headers: new Headers({ origin }),
        asResponse: true,
      })
      .catch((error: unknown) => error)) as Response;
    expect(refused.status).toBe(400);
    expect(refused.headers.getSetCookie().some((cookie) => cookie.includes("last_used_login_method"))).toBe(false);
    expect(await getDb().select().from(verification).where(eq(verification.identifier, "sign-in-otp-pat@example.com"))).toHaveLength(1);
  });
});
