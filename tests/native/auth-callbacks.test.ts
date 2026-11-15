import { betterAuth, type BetterAuthOptions } from "better-auth";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/auth/[...all]/route";
import { getAuth, requestMagicLink } from "../../lib/auth";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";
describe("docs/specs/native-apps.md", () => {
  let mailer: MemoryMailer;
  beforeEach(async () => { ({ mailer } = await resetApp()); });

  it("refuses custom-scheme redirects on every auth path with origin and CSRF checks explicitly enabled", async () => {
    // Better Auth defaults skipOriginCheck to true under Vitest. Override both
    // settings on this real auth instance, retaining the production hooks/plugins.
    const options = getAuth().options;
    const auth = betterAuth({
      ...options,
      // Include Expo's development scheme as well as the production scheme.
      trustedOrigins: ["realti://", "exp://"],
      logger: { disabled: true },
      advanced: { ...options.advanced, disableOriginCheck: false, disableCSRFCheck: false },
    });
    const context = await auth.$context;
    expect(context.skipOriginCheck).toBe(false);
    expect(context.skipCSRFCheck).toBe(false);
    expect(context.trustedOrigins).toContain("realti://");
    for (const scheme of ["realti://evil/path", "realti:evil", "REALTI://evil", "exp://evil/path"]) {
      for (const [method, path] of [["GET", "/reset-password/x"], ["GET", "/delete-user/callback"], ["POST", "/sign-in/social"], ["POST", "/link-social"], ["GET", "/verify-email"], ["GET", "/magic-link/verify"]]) {
        for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL", "redirectTo", "callbackUrl"]) {
          for (const source of method === "POST" ? ["body", "query"] : ["query"]) {
            const url = new URL(`${origin}/api/auth${path}`);
            url.searchParams.set("token", "x");
            url.searchParams.set("callbackURL", "/login");
            const body: Record<string, unknown> = { provider: "missing", callbackURL: "/login" };
            if (source === "body") body[field] = scheme;
            else url.searchParams.set(field, scheme);
            const response = await auth.handler(new Request(url, {
              method, headers: { origin, "content-type": "application/json" },
              ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
            }));
            const location = response.headers.get("location");
            expect(location ? new URL(location, origin).origin : origin, `${path}: ${field}=${scheme}`).toBe(origin);
            expect(location ?? "").not.toContain("cookie=");
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ message: "invalid_callback" });
          }
        }
      }
    }
    // Demonstrate that the upstream CSRF/origin protection is active, too.
    const crossSite = await auth.handler(new Request(`${origin}/api/auth/sign-in/magic-link`, {
      method: "POST", headers: { origin: "https://evil.example", cookie: "test=1", "content-type": "application/json" },
      body: JSON.stringify({ email: "bea@example.com", callbackURL: "/" }),
    }));
    expect(crossSite.status).toBe(403);
  });

  it("rejects non-string and duplicate callbacks on auth paths outside magic-link sign-in", async () => {
    const auth = getAuth();
    for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL", "redirectTo", "callbackUrl"]) {
      const url = new URL(`${origin}/api/auth/reset-password/x?callbackURL=%2Flogin`);
      url.searchParams.delete(field);
      url.searchParams.append(field, "/login");
      url.searchParams.append(field, "/login");
      const duplicated = await auth.handler(new Request(url));
      expect(duplicated.status, field).toBe(400);
      expect(await duplicated.json()).toMatchObject({ message: "invalid_callback" });
      for (const value of [null, 1, {}, ["/login"]]) {
        const response = await auth.handler(new Request(`${origin}/api/auth/sign-in/social`, {
          method: "POST", headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ provider: "missing", [field]: value }),
        }));
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ message: "invalid_callback" });
      }
    }
  });

  it("keeps OAuth disabled until expo cookie-in-redirect has its own security review", () => {
    const options: BetterAuthOptions = getAuth().options;
    expect(Object.keys(options.socialProviders ?? {}), "Adding a social provider requires its own review of Expo cookie-in-redirect").toEqual([]);
  });

  it("a realti:// callbackURL is refused, and no Location header from any auth route contains cookie=", async () => {
    await requestMagicLink({ email: "bea@example.com", origin });
    const token = new URL(mailer.sent[0]!.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL"]) {
      for (const path of ["/sign-in/magic-link", "/magic-link/verify", "/verify-email"]) {
        for (const source of ["body", "query"]) {
          const url = new URL(`${origin}/api/auth${path}`);
          url.searchParams.set("token", token);
          const body: Record<string, string> = { email: "bea@example.com" };
          if (source === "query") url.searchParams.set(field, "realti://sign-in");
          else body[field] = "realti://sign-in";
          // Verification routes accept GET, but a body on POST must be refused too.
          const post = source === "body" || path === "/sign-in/magic-link";
          const response = await (post ? POST : GET)(new Request(url, {
            method: post ? "POST" : "GET",
            headers: { origin, "content-type": "application/json" },
            ...(post ? { body: JSON.stringify(body) } : {}),
          }));
          expect(response.headers.get("location") ?? "").not.toContain("cookie=");
          // Unsupported methods may be rejected before hooks run.
          if (source === "body" && path !== "/sign-in/magic-link") continue;
          expect({ path, source, field, status: response.status }).toMatchObject({ status: 400 });
          expect(await response.json()).toMatchObject({ message: "invalid_callback" });
        }
      }
    }
  });
  it("refuses absolute, encoded, malformed and unapproved error callbacks before sending mail", async () => {
    for (const value of ["https://localhost:3000/account", "//evil.example", "/%252fevil.example", "/\\evil.example", "/bad%", ""]) {
      for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL"]) {
        const response = await POST(new Request(`${origin}/api/auth/sign-in/magic-link`, {
          method: "POST", headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ email: "bea@example.com", [field]: value }),
        }));
        expect(response.status, `${field}=${value}`).toBe(400);
      }
    }
    const refused = await POST(new Request(`${origin}/api/auth/sign-in/magic-link`, {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email: "bea@example.com", errorCallbackURL: "/account" }),
    }));
    expect(refused.status).toBe(400);
    expect(mailer.sent).toHaveLength(0);
  });

  it("keeps successful and failed auth redirects on the configured HTTP origin without cookies in Location", async () => {
    await requestMagicLink({ email: "bea@example.com", origin, callbackUrl: "/account", errorToLogin: true });
    const link = new URL(mailer.sent[0]!.text.match(/https?:\/\/\S+/)![0]);
    for (let i = 0; i < 2; i++) {
      const response = await GET(new Request(link, { headers: { "expo-origin": "realti://" } }));
      const location = response.headers.get("location")!;
      expect(new URL(location).origin).toBe(origin);
      expect(location).not.toContain("cookie=");
      expect(response.status).toBe(302);
      if (i === 0) expect(response.headers.getSetCookie().join()).toContain("session_token=");
      else expect(new URL(location).pathname).toBe("/login");
    }
  });

  it("disables public one-time-token and Expo proxy endpoints while allowing server API use", async () => {
    for (const [path, method] of [["/one-time-token/generate", "GET"], ["/one-time-token/verify", "POST"], ["/expo-authorization-proxy", "GET"]]) {
      for (const suffix of ["", "/"]) {
        const response = await getAuth().handler(new Request(`${origin}/api/auth${path}${suffix}`, { method }));
        expect(response.status).toBe(404);
      }
    }
  });
});
