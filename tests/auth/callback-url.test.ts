import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { middleware } from "../../middleware";
import { isSafeCallbackUrl, requestMagicLink, sessionCookieName } from "../../lib/auth";
import { redactForLog } from "../../lib/log";
import { resetApp } from "../helpers/db";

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
