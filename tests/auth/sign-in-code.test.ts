import { createHash } from "node:crypto";
import { emailOTP } from "better-auth/plugins";
import { eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "../../app/api/auth/[...all]/route";
import { verifySignInCodeAction } from "../../app/login/actions";
import { disabledEmailOtpPaths, getAuth, requestMagicLink } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { emailDispatches, session, user, verification } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

const origin = "http://localhost:3000";

// What emailOTP's storeOTP: "hashed" keeps: SHA-256 of the code, base64url without padding.
function hashed(code: string) {
  return createHash("sha256").update(code).digest("base64url");
}

function lastMail(mailer: MemoryMailer) {
  const message = mailer.sent[mailer.sent.length - 1];
  if (!message) throw new Error("no mail");
  return message;
}

function mailedCode(mailer: MemoryMailer) {
  const code = lastMail(mailer).text.match(/Or enter this code: (\d{6})\n/)?.[1];
  if (!code) throw new Error("no code in the email");
  return code;
}

async function codeRows(email: string) {
  return getDb().select().from(verification).where(eq(verification.identifier, `sign-in-otp-${email}`));
}

async function sessionsFor(email: string) {
  return getDb()
    .select({ id: session.id })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(eq(user.email, email));
}

async function mailCode(email: string, mailer: MemoryMailer) {
  const result = await requestMagicLink({ email, origin, callbackUrl: "/" });
  expect(result).toEqual({ ok: true, code: "check_email" });
  return mailedCode(mailer);
}

describe("docs/specs/sign-in-and-account.md", () => {
  let mailer: MemoryMailer;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
  });

  describe("the sign-in email", () => {
    it("carries the link and a 6-digit code, stored hashed for 15 minutes", async () => {
      const before = Date.now();
      await requestMagicLink({ email: "Bea@Example.com", origin, callbackUrl: "/s/abc/offers" });
      const message = lastMail(mailer);
      expect(message.to).toBe("bea@example.com");
      expect(message.subject).toBe("Sign in to Realti");
      const link = message.text.match(/https?:\/\/\S+/)?.[0] ?? "";
      expect(new URL(link).searchParams.get("callbackURL")).toBe("/s/abc/offers");
      const code = mailedCode(mailer);
      expect(message.text).toBe(
        `Sign in to Realti with this link:\n${link}\n\nOr enter this code: ${code}\n\n` +
          "The link and the code work once and expire in 15 minutes. If you didn't ask to sign in, you can ignore this email.\n",
      );

      const [row, ...rest] = await codeRows("bea@example.com");
      expect(rest).toHaveLength(0);
      expect(row?.value).toBe(`${hashed(code)}:0`);
      expect(row?.value).not.toContain(code);
      const lifetime = (row?.expiresAt.getTime() ?? 0) - before;
      expect(lifetime).toBeGreaterThan(14 * 60 * 1000);
      expect(lifetime).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);
    });

    it("still gives tests/helpers/session.ts a link to open", async () => {
      const signedIn = await signIn("pat@example.com", mailer);
      expect(signedIn.email).toBe("pat@example.com");
      expect(lastMail(mailer).text).toMatch(/Or enter this code: \d{6}\n/);
    });

    it("writes no code for a blocked, capped, or undelivered address", async () => {
      process.env.SIGNUP_ALLOWLIST = "buyer@example.com";
      await requestMagicLink({ email: "stranger@example.com", origin, callbackUrl: "/" });
      expect(mailer.sent).toHaveLength(0);
      expect(await codeRows("stranger@example.com")).toHaveLength(0);
      delete process.env.SIGNUP_ALLOWLIST;

      for (let n = 0; n < 5; n += 1) await requestMagicLink({ email: "buyer@example.com", origin, callbackUrl: "/" });
      expect(mailer.sent).toHaveLength(5);
      const fifth = mailedCode(mailer);
      expect(await codeRows("buyer@example.com")).toHaveLength(5);
      expect(await requestMagicLink({ email: "buyer@example.com", origin, callbackUrl: "/" }))
        .toMatchObject({ ok: false, code: "email_rate", retryAfter: expect.any(Number) });
      expect(mailer.sent).toHaveLength(5);
      expect(await codeRows("buyer@example.com")).toHaveLength(5);
      // The capped request didn't replace the newest code, so the last email's code still works.
      expect(await redirectPath(() => verifySignInCodeAction("buyer@example.com", fifth, "/"))).toBe("/");

      mailer.failNext = true;
      await requestMagicLink({ email: "pat@example.com", origin, callbackUrl: "/" });
      expect(await codeRows("pat@example.com")).toHaveLength(0);
      expect(await getDb().select().from(emailDispatches).where(eq(emailDispatches.email, "pat@example.com"))).toHaveLength(0);
    });

    it("makes an older code unusable once a newer email is sent", async () => {
      const first = await mailCode("bea@example.com", mailer);
      let second = await mailCode("bea@example.com", mailer);
      // One in a million: draw again rather than flake.
      while (second === first) second = await mailCode("bea@example.com", mailer);
      expect(await verifySignInCodeAction("bea@example.com", first, "/")).toEqual({ ok: false, code: "code_invalid" });
      expect(await redirectPath(() => verifySignInCodeAction("bea@example.com", second, "/"))).toBe("/");
    });
  });

  describe("signing in with the code", () => {
    it("signs in and goes to the accepted callback", async () => {
      await insertUser("bea@example.com");
      const code = await mailCode("bea@example.com", mailer);
      expect(await redirectPath(() => verifySignInCodeAction("Bea@Example.com", code, "/s/abc/offers"))).toBe(
        "/s/abc/offers",
      );
      expect(await sessionsFor("bea@example.com")).toHaveLength(1);
      // Used once: the same code doesn't work again.
      expect(await codeRows("bea@example.com")).toHaveLength(0);
      expect(await verifySignInCodeAction("bea@example.com", code, "/")).toEqual({ ok: false, code: "code_invalid" });
    });

    it("falls back to / for a rejected callback", async () => {
      const code = await mailCode("bea@example.com", mailer);
      expect(await redirectPath(() => verifySignInCodeAction("bea@example.com", code, "//evil.example"))).toBe("/");
    });

    it("creates the user on a first sign-in, as the link does", async () => {
      const code = await mailCode("new@example.com", mailer);
      expect(await getDb().select().from(user).where(eq(user.email, "new@example.com"))).toHaveLength(0);
      expect(await redirectPath(() => verifySignInCodeAction("new@example.com", code, "/"))).toBe("/");
      const [created] = await getDb().select().from(user).where(eq(user.email, "new@example.com"));
      expect(created?.emailVerified).toBe(true);
      expect(await sessionsFor("new@example.com")).toHaveLength(1);
    });

    it("refuses three wrong codes, then calls the right one expired", async () => {
      const code = await mailCode("bea@example.com", mailer);
      const wrong = code === "000000" ? "111111" : "000000";
      for (let n = 0; n < 3; n += 1) {
        expect(await verifySignInCodeAction("bea@example.com", wrong, "/")).toEqual({ ok: false, code: "code_invalid" });
      }
      expect(await verifySignInCodeAction("bea@example.com", code, "/")).toEqual({ ok: false, code: "code_expired" });
      expect(await sessionsFor("bea@example.com")).toHaveLength(0);
    });

    it("says an expired code is expired or wrong", async () => {
      const code = await mailCode("bea@example.com", mailer);
      await getDb()
        .update(verification)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(verification.identifier, "sign-in-otp-bea@example.com"));
      const result = await verifySignInCodeAction("bea@example.com", code, "/");
      expect(result.ok).toBe(false);
      expect(["code_expired", "code_invalid"]).toContain(result.code);
      expect(await sessionsFor("bea@example.com")).toHaveLength(0);
    });

    it("strips everything but digits and needs exactly six", async () => {
      const code = await mailCode("bea@example.com", mailer);
      expect(await verifySignInCodeAction("bea@example.com", code.slice(0, 5), "/")).toEqual({
        ok: false,
        code: "code_invalid",
      });
      expect(await verifySignInCodeAction("bea@example.com", `${code}1`, "/")).toEqual({
        ok: false,
        code: "code_invalid",
      });
      // Neither one reached Better Auth, so no try was used.
      expect((await codeRows("bea@example.com"))[0]?.value).toBe(`${hashed(code)}:0`);

      const spaced = ` ${code.slice(0, 3)} -${code.slice(3)}\n`;
      expect(await redirectPath(() => verifySignInCodeAction("bea@example.com", spaced, "/"))).toBe("/");
    });

    it("refuses a code for another address", async () => {
      await mailCode("bea@example.com", mailer);
      const patCode = await mailCode("pat@example.com", mailer);
      expect(await verifySignInCodeAction("bea@example.com", patCode, "/")).toEqual({ ok: false, code: "code_invalid" });
      expect(await sessionsFor("bea@example.com")).toHaveLength(0);
    });
  });

  describe("the auth configuration", () => {
    it("adds emailOTP after the magic link and nextCookies last", () => {
      const { options } = getAuth();
      // tests/auth/passkey-config.test.ts covers the passkey and lastLoginMethod plugins between them.
      expect(options.plugins?.map((plugin) => plugin.id)).toEqual([
        "magic-link",
        "email-otp",
        "passkey",
        "last-login-method",
        "expo",
        "one-time-token",
        "next-cookies",
      ]);
      expect(options.session?.freshAge).toBe(60 * 60 * 24);
    });

    it("never sends a code by itself", async () => {
      const plugin = getAuth().options.plugins?.find((candidate) => candidate.id === "email-otp");
      const send = (plugin?.options as Parameters<typeof emailOTP>[0] | undefined)?.sendVerificationOTP;
      expect(send).toBeDefined();
      await expect(send?.({ email: "bea@example.com", otp: "123456", type: "sign-in" })).rejects.toThrow(
        "email OTP is sent only inside the magic-link email",
      );
      expect(mailer.sent).toHaveLength(0);
    });
  });

  describe("emailOTP's other HTTP paths", () => {
    it("disables every path the plugin adds except sign-in", () => {
      const plugin = emailOTP({ sendVerificationOTP: async () => {} });
      const paths = Object.values(plugin.endpoints)
        .map((endpoint) => endpoint.path)
        .filter((path): path is string => typeof path === "string");
      expect(paths).toContain("/sign-in/email-otp");
      expect([...disabledEmailOtpPaths].sort()).toEqual(paths.filter((path) => path !== "/sign-in/email-otp").sort());
    });

    it("answers 404 for each disabled path through the route handler", async () => {
      // An existing user, so the password-reset paths would send too.
      const member = await insertUser("bea@example.com");
      const body = {
        email: "bea@example.com",
        newEmail: "other@example.com",
        type: "sign-in",
        otp: "123456",
        password: "correct horse battery staple",
      };
      for (const path of disabledEmailOtpPaths) {
        const response = await POST(
          new Request(`${origin}/api/auth${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", origin },
            body: JSON.stringify(body),
          }),
        );
        expect({ path, status: response.status }).toEqual({ path, status: 404 });
        const trailing = await POST(
          new Request(`${origin}/api/auth${path}/`, {
            method: "POST",
            headers: { "content-type": "application/json", origin },
            body: JSON.stringify(body),
          }),
        );
        expect({ path, status: trailing.status }).toEqual({ path, status: 404 });
      }
      expect(mailer.sent).toHaveLength(0);
      expect(await getDb().select().from(verification).where(like(verification.identifier, "%-otp-%"))).toHaveLength(0);

      // Sign-in stays on: a wrong code is refused, not missing.
      const signInResponse = await POST(
        new Request(`${origin}/api/auth/sign-in/email-otp`, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify({ email: "bea@example.com", otp: "123456" }),
        }),
      );
      expect(signInResponse.status).toBe(400);
      expect(await getDb().select().from(session).where(eq(session.userId, member.id))).toHaveLength(0);
    });
  });
});
