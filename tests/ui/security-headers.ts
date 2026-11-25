import { expect, type APIResponse } from "@playwright/test";

export function expectResponseHeaders(response: APIResponse, kind: string) {
  const values = (name: string) => response.headersArray().filter(header => header.name.toLowerCase() === name).map(header => header.value);
  expect(values("strict-transport-security"), kind).toEqual(["max-age=31536000"]);
  const policy = values("content-security-policy");
  expect(policy, kind).toHaveLength(1);
  expect(policy[0], kind).toContain("frame-ancestors 'none'");
  expect(policy[0], kind).not.toContain("'unsafe-eval'");
  expect(policy[0], kind).not.toMatch(/nonce-|strict-dynamic/);
  expect(values("x-frame-options"), kind).toEqual(["DENY"]);
  expect(values("x-content-type-options"), kind).toEqual(["nosniff"]);
  expect(values("referrer-policy"), kind).toEqual(["strict-origin-when-cross-origin"]);
}

