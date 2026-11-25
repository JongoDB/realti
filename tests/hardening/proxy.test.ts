import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy, config } from "../../proxy";
import { sessionCookieName } from "../../lib/session-cookie";

const origin = "http://localhost:3341";
describe("docs/specs/ci-hardening.md · RLT-29 Proxy rename", () => {
  it("uses the Next 16 proxy.ts file convention", () => {
    expect(existsSync(resolve(import.meta.dirname, "../../proxy.ts"))).toBe(true);
    expect(existsSync(resolve(import.meta.dirname, "../../middleware.ts"))).toBe(false);
  });
  it("keeps the matcher, protected routes and safe callback bytes", () => {
    expect(config.matcher).toEqual(["/((?!_next/static|_next/image|favicon.ico).*)"]);
    for (const path of ["/s/search?minBaths=1.5&q=%4Dain", "/account"]) {
      const response = proxy(new NextRequest(origin + path));
      expect(response.status).toBe(307);
      const target = new URL(response.headers.get("location")!);
      expect(target.pathname).toBe("/login");
      expect(target.searchParams.get("callbackUrl")).toBe(path);
    }
    expect(proxy(new NextRequest(origin + "/")).headers.get("location")).toBe(origin + "/login");
    const unsafe = proxy(new NextRequest(origin + "/s/search?q=*"));
    expect(new URL(unsafe.headers.get("location")!).searchParams.has("callbackUrl")).toBe(false);
  });

  it("keeps login, invite, API and public routes open and checks cookie presence only", () => {
    for (const path of ["/login", "/login/nested", "/invite", "/invite/token", "/api/version", "/icon.svg"]) {
      expect(proxy(new NextRequest(origin + path)).headers.get("x-middleware-next"), path).toBe("1");
    }
    const present = new NextRequest(origin + "/account", { headers: { cookie: `${sessionCookieName}=present-but-not-authorized` } });
    expect(proxy(present).headers.get("x-middleware-next")).toBe("1");
    const empty = new NextRequest(origin + "/account", { headers: { cookie: `${sessionCookieName}=` } });
    expect(proxy(empty).status).toBe(307);
  });
});
