import { describe, expect, it } from "vitest";
import { navItemSchema, pageMessageSchema, navigationSchema } from "../../lib/native/bridge";
import { isNativeShell, nativeShellInfo } from "../../lib/native/shell";

const href = "/s/123e4567-e89b-42d3-a456-426614174000";
const item = { key: "homes", label: "Homes", href, current: true };

describe("docs/specs/native-apps.md", () => {
  it("validates bounded app history positions without treating metadata as sender authentication", () => {
    const hint = { version: 1, type: "history", action: "replace", href: `${href}/plan?homeId=fixture`, documentId: "11111111-1111-4111-8111-111111111111", position: 2 };
    for (const action of ["push", "replace", "pop"]) expect(pageMessageSchema.parse({ ...hint, action })).toEqual({ ...hint, action });
    for (const invalid of [{ action: "back" }, { position: -1 }, { position: 1.5 }, { position: Number.MAX_SAFE_INTEGER + 1 }, { documentId: "not-an-id" }, { href: "//foreign.test/path" }, { href: "/api/native/handoff" }, { href: "/" + "x".repeat(2048) }, { extra: true }]) {
      expect(pageMessageSchema.safeParse({ ...hint, ...invalid }).success).toBe(false);
    }
  });
  it("detects the app token without treating normal browsers as the shell", () => {
    for (const ua of ["RealtiApp/0.3.0-rc.1 (12)", "RealtiApp/0.2.0 (4)", "Mozilla/5.0 RealtiApp/1.2.3 (10; iPhone; iOS 27)"]) expect(isNativeShell(ua)).toBe(true);
    for (const ua of [null, "", "Safari/1.2.3", "NotRealtiApp/0.2.0 (4)", "RealtiApp/nope", "RealtiApp/0.2.0 (x)"]) expect(isNativeShell(ua)).toBe(false);
  });
  it("uses one parser for shell detection and prerelease version display", () => {
    expect(nativeShellInfo("Mozilla/5.0 RealtiApp/0.3.0-rc.1 (12)")).toEqual({ version: "0.3.0-rc.1", build: "12" });
    expect(nativeShellInfo("Safari")).toBeNull();
  });
  it("parses version 1 chrome, haptic, share and add-passkey messages", () => {
    for (const message of [
      { version: 1, type: "chrome", nav: [item] },
      { version: 1, type: "chrome", nav: null },
      ...["selection", "light", "medium", "success", "error"].map(kind => ({ version: 1, type: "haptic", kind })),
      { version: 1, type: "share", url: "https://realti.example/s/123", title: "A home" },
      { version: 1, type: "add-passkey" },
    ]) expect(pageMessageSchema.parse(message)).toEqual(message);
    for (const message of [{ version: 2, type: "chrome", nav: null }, { version: 1, type: "haptic", kind: "heavy" }, { version: 1, type: "share", url: "javascript:alert(1)", title: "" }, { version: 1, type: "unknown" }]) expect(pageMessageSchema.safeParse(message).success).toBe(false);
  });
  it("constrains NavItem.href to a UUID search path without traversal or another host", () => {
    for (const valid of ["/s/00000000-0000-0000-0000-000000000001", href, `${href}/offers`, `${href}/homes/new`]) expect(navItemSchema.parse({ ...item, href: valid }).href).toBe(valid);
    for (const invalid of ["https://other.example" + href, "//other.example" + href, "javascript:alert(1)", `${href}/../account`, `${href}/%2e%2e/account`, `${href}/.%2e`, `${href}/homes/..`, `${href}\\..\\account`, "/s/not-a-uuid/offers", "/account", `${href}/offers?to=https://other.example`, `${href}/offers#x`]) expect(navItemSchema.safeParse({ ...item, href: invalid }).success, invalid).toBe(false);
  });
  it("validates injected navigation arguments before passing them to the router", () => {
    expect(navigationSchema.parse([`${href}/homes/new`, "push"])).toEqual([`${href}/homes/new`, "push"]);
    expect(navigationSchema.parse(["/account", "replace"])).toEqual(["/account", "replace"]);
    for (const path of [`${href}?minBaths=1.5`, `${href}/homes/new?address=12%20Main%20St`, `${href}#comments`]) expect(navigationSchema.parse([path, "push"])).toEqual([path, "push"]);
    for (const args of [["/api/native/handoff", "push"], ["/api?x=1", "replace"], ["/api#x", "push"], ["/%61pi/private", "push"], ["/%2fother.example", "push"], ["/a/%2e%2e/account", "push"], ["/_next/static/file", "push"], ["javascript:alert(1)", "push"], ["//other.example", "replace"], ["/a/../account", "replace"], [href, "reload"]]) expect(navigationSchema.safeParse(args).success).toBe(false);
  });
  it("bounds every payload string and navigation collection", () => {
    const chrome = (nav: unknown[]) => ({ version: 1, type: "chrome", nav });
    const share = (url: string, title = "Home") => ({ version: 1, type: "share", url, title });
    expect(navItemSchema.safeParse({ ...item, label: "a".repeat(40) }).success).toBe(true);
    expect(navItemSchema.safeParse({ ...item, label: "a".repeat(41) }).success).toBe(false);
    const longHref = href + "/" + "a".repeat(200 - href.length - 1);
    expect(navItemSchema.safeParse({ ...item, href: longHref }).success).toBe(true);
    expect(navItemSchema.safeParse({ ...item, href: longHref + "a" }).success).toBe(false);
    expect(navigationSchema.safeParse([longHref + "a", "push"]).success).toBe(false);
    const five = ["homes", "offers", "add", "plan", "brief"].map(key => ({ ...item, key }));
    expect(pageMessageSchema.safeParse(chrome(five)).success).toBe(true);
    expect(pageMessageSchema.safeParse(chrome([...five, { ...item, key: "people" }])).success).toBe(false);
    expect(pageMessageSchema.safeParse(chrome([item, item])).success).toBe(false);
    const url = "https://realti.example/" + "a".repeat(2048 - "https://realti.example/".length);
    expect(pageMessageSchema.safeParse(share(url, "a".repeat(200))).success).toBe(true);
    expect(pageMessageSchema.safeParse(share(url + "a")).success).toBe(false);
    expect(pageMessageSchema.safeParse(share(url, "a".repeat(201))).success).toBe(false);
    for (const invalid of ["not a URL", "https://realti.example\\@evil.example/", "https://user:pw@realti.example/"]) {
      expect(pageMessageSchema.safeParse(share(invalid)).success).toBe(false);
    }
  });
  it.each([
    `${href}/..%2F..%2Fapi%2Fversion`, `${href}/..%2f..%2fapi%2fversion`,
    `${href}/..%5C..%5Capi%5Cversion`, `${href}/a%2Eb`, `${href}/a%2eb`,
    `${href}/..%252F..%252Fapi`, `${href}/a%252Eb`,
  ])('rejects encoded path separators and dots: %s', path => {
    expect(navigationSchema.safeParse([path, 'push']).success).toBe(false);
  });
  it('allows encoded separators and dots in query values', () => {
    expect(navigationSchema.safeParse([`${href}?q=Main%20St%2E&from=%2Faccount`, 'push']).success).toBe(true);
  });

});
