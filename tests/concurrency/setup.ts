import { afterEach, beforeEach, expect, vi } from "vitest";

process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.EMAIL_FROM ??= "Realti <noreply@example.com>";

export const unexpectedFetch = vi.fn<typeof fetch>(async () => {
  throw new Error("unexpected_test_network_request");
});
beforeEach(() => {
  unexpectedFetch.mockClear();
  vi.stubGlobal("fetch", vi.fn<typeof fetch>((...args) => unexpectedFetch(...args)));
});
afterEach(() => {
  expect(unexpectedFetch, "Use an explicit local fetch fixture").not.toHaveBeenCalled();
});
