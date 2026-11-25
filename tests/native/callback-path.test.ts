import { describe, expect, it } from "vitest";
import { isSafeCallbackPath, safeCallbackPath } from "../../lib/native/callback-path";
import { acceptedCallbackUrl, isSafeCallbackUrl, loginErrorCallback } from "../../lib/callback-url";

// Preserve every input from the former native/web parity test, with explicit
// expectations for the existing once-decoded validation and original-path return.
const cases: [string | null | undefined, string, boolean][] = [
  [null, "/", false], [undefined, "/", false], ["", "/", false],
  ["/", "/", true], ["/account", "/account", true],
  ["/s/a?sort=newest", "/s/a?sort=newest", true], ["/invite/abc", "/invite/abc", true],
  ["/s/a/../b", "/s/a/../b", true], ["/s/a%20b", "/", false],
  ["/s/a%2520b", "/s/a%2520b", true], ["/s/%", "/", false],
  ["/s/%00", "/", false], ["/s/%2500", "/s/%2500", true],
  ["//evil.test", "/", false], ["https://evil.test/s/a", "/", false],
  ["realti://s/a?token=secret", "/", false], ["/\\evil.test", "/", false],
  ["/s/a\\b", "/", false], ["/%2fevil.test", "/", false],
  ["/%252fevil.test", "/", false], ["/s/%5cfoo", "/", false],
  ["/s/%255cfoo", "/", false], ["/s/a#fragment", "/", false],
  ["/s/a\n", "/", false], ["/s/a?x=%2f%2fevil.test", "/", false],
];

describe.each(["https://realti-beta.jondevs.com", "http://localhost:3340"])("docs/specs/native-apps.md · RLT-155 callback paths at %s", origin => {
  it.each(cases)("validates %j without changing accepted path bytes", (value, path, safe) => {
    expect(safeCallbackPath(value, origin)).toBe(path);
    expect(isSafeCallbackPath(value, origin)).toBe(safe);
  });

  it("keeps the public web exports and double-encoded login error callback", () => {
    expect(acceptedCallbackUrl("/s/a?sort=newest", origin)).toBe("/s/a?sort=newest");
    expect(isSafeCallbackUrl("/%252fevil.test", origin)).toBe(false);
    expect(loginErrorCallback("/s/a?sort=newest")).toBe("/login?callbackUrl=%252Fs%252Fa%253Fsort%253Dnewest");
    expect(loginErrorCallback("/")).toBe("/login");
  });
});

describe("docs/specs/native-apps.md · RLT-155 invalid callback origin", () => {
  it("refuses a callback when its configured origin cannot be parsed", () => {
    expect(safeCallbackPath("/account", "not an origin")).toBe("/");
    expect(isSafeCallbackPath("/account", "not an origin")).toBe(false);
  });
});
