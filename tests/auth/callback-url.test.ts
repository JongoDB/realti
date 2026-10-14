import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SearchPage from "../../app/s/[searchId]/page";
import { middleware } from "../../middleware";
import { getAuth, isSafeCallbackUrl, requestMagicLink, sessionCookieName } from "../../lib/auth";
import { redactForLog } from "../../lib/log";
import { resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { redirectPath } from "../helpers/redirect";

const origin = "http://localhost:3000";

describe("docs/specs/shared-search.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("accepts a home path and rejects open redirects", () => {
    const path = "/s/search-id/homes/home-id";
    expect(isSafeCallbackUrl(path, origin)).toBe(true);
    expect(isSafeCallbackUrl("//evil.example", origin)).toBe(false);
    expect(isSafeCallbackUrl("/\\evil.example", origin)).toBe(false);
    expect(isSafeCallbackUrl("/\\/evil.example", origin)).toBe(false);
    expect(isSafeCallbackUrl("https://evil.example/s", origin)).toBe(false);
    expect(isSafeCallbackUrl("/%2Fevil%2Eexample", origin)).toBe(false);
    expect(isSafeCallbackUrl("/%5Cevil%2Eexample", origin)).toBe(false);
    expect(isSafeCallbackUrl("/%2F%2Fevil.example", origin)).toBe(false);
    expect(isSafeCallbackUrl("/%252Fevil.example", origin)).toBe(false);
    expect(isSafeCallbackUrl(undefined, origin)).toBe(false);
    expect(sessionCookieName).toBe("better-auth.session_token");
  });

  it("stores the relative home path on the magic link and no external origin", async () => {
    const homePath = "/s/search-id/homes/home-id";
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const error = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const info = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    try {
      const { mailer } = await resetApp();
      const result = await requestMagicLink({
        email: "buyer@example.com",
        callbackUrl: homePath,
        origin,
      });
      expect(result).toEqual({ ok: true, code: "check_email" });
      const message = mailer.sent[0];
      expect(message).toBeDefined();
      const link = message?.text.match(/https?:\/\/\S+/)?.[0];
      expect(link).toBeDefined();
      const url = new URL(link ?? "");
      expect(url.origin).toBe(origin);
      expect(url.searchParams.get("callbackURL")).toBe(homePath);
      expect(url.searchParams.get("callbackURL") ?? "").not.toMatch(/^https?:/i);
      expect(message?.text).not.toContain("evil.example");
      expect(message?.text).not.toContain("//evil.example");

      const rejected = await requestMagicLink({
        email: "other@example.com",
        callbackUrl: "https://evil.example/s",
        origin,
      });
      expect(rejected).toEqual({ ok: true, code: "check_email" });
      const rejectedLink = mailer.sent[1]?.text.match(/https?:\/\/\S+/)?.[0] ?? "";
      expect(new URL(rejectedLink).searchParams.get("callbackURL")).toBe("/");
      expect(rejectedLink).not.toContain("evil.example");

      const token = url.searchParams.get("token") ?? "";
      expect(token.length).toBeGreaterThan(0);
      expect(logs.join("\n")).not.toContain(token);
      expect(logs.join("\n")).not.toContain(homePath);
    } finally {
      spy.mockRestore();
      warn.mockRestore();
      error.mockRestore();
      info.mockRestore();
    }
  });

  it("stores slash-encoded callbacks as / and verify stays on this host", async () => {
    const encoded = ["/%2Fevil%2Eexample", "/%5Cevil%2Eexample", "/%2F%2Fevil.example", "/%252Fevil.example"];
    for (const [index, callbackUrl] of encoded.entries()) {
      const { mailer } = await resetApp();
      const result = await requestMagicLink({
        email: `encoded-${index}@example.com`,
        callbackUrl,
        origin,
      });
      expect(result).toEqual({ ok: true, code: "check_email" });
      const link = new URL(mailer.sent[0]?.text.match(/https?:\/\/\S+/)?.[0] ?? "");
      expect(link.searchParams.get("callbackURL")).toBe("/");
      expect(link.origin).toBe(origin);
      const token = link.searchParams.get("token");
      expect(token).toBeTruthy();
      const response = (await getAuth().api.magicLinkVerify({
        query: { token: token ?? "", callbackURL: "/" },
        headers: new Headers({ origin }),
        asResponse: true,
      } as never)) as Response;
      const location = response.headers.get("location") ?? "";
      expect(new URL(location).origin).toBe(origin);
      expect(location).not.toContain("evil.example");
    }
  });

  it("redirects signed-out search routes to login with a safe callbackUrl", async () => {
    const safe = new NextRequest("http://localhost:3000/s/search-id/homes/home-id?x=1");
    const safeResponse = await middleware(safe);
    expect(safeResponse.headers.get("location")).toBe(
      "http://localhost:3000/login?callbackUrl=%2Fs%2Fsearch-id%2Fhomes%2Fhome-id%3Fx%3D1",
    );

    const home = new NextRequest("http://localhost:3000/");
    const homeResponse = await middleware(home);
    expect(homeResponse.headers.get("location")).toBe("http://localhost:3000/login");

    const unsafe = new NextRequest("http://localhost:3000/s/search-id?q=*");
    const unsafeResponse = await middleware(unsafe);
    const location = unsafeResponse.headers.get("location") ?? "";
    expect(location.startsWith("http://localhost:3000/login")).toBe(true);
    expect(location).not.toContain("callbackUrl");
  });

  it("keeps the search query when a session cookie does not establish a session", async () => {
    setTestRequestHeaders(new Headers({ cookie: `${sessionCookieName}=forged` }));
    const searchId = "search-id";
    const safe = await redirectPath(() =>
      SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ x: "1" }),
      }),
    );
    expect(safe).toBe(`/login?callbackUrl=/s/${searchId}?x=1`);

    const unsafe = await redirectPath(() =>
      SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ q: "*" }),
      }),
    );
    expect(unsafe).toBe("/login");
  });

  it("redacts invite tokens in paths and callbackUrl query values", () => {
    expect(redactForLog("/invite/abc123")).toBe("/invite/[invite]");
    expect(redactForLog("/login?callbackUrl=%2Finvite%2Fabc123")).toBe(
      "/login?callbackUrl=[invite]",
    );
    expect(redactForLog("/login?callbackURL=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")).toBe(
      "/login?callbackURL=[invite]",
    );
  });
});

describe("docs/specs/sign-in-and-account.md: Account page", () => {
  it("redirects /account with no session cookie to sign in, coming back to /account", async () => {
    const response = await middleware(new NextRequest("http://localhost:3000/account"));
    expect(response.headers.get("location")).toBe("http://localhost:3000/login?callbackUrl=%2Faccount");

    const signedIn = new NextRequest("http://localhost:3000/account", {
      headers: { cookie: `${sessionCookieName}=anything` },
    });
    expect((await middleware(signedIn)).headers.get("location")).toBeNull();
  });
});
