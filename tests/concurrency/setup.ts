import { afterEach, beforeEach, expect, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { hardeningDatabaseUrl } from "./postgres";

// The normal application DB accessor must use only the guarded disposable target.
process.env.DATABASE_URL = hardeningDatabaseUrl();

process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.EMAIL_FROM ??= "Realti <noreply@example.com>";
process.env.MAIL_HASH_KEY = JSON.stringify({ active: "test1", keys: { test1: randomBytes(32).toString("hex") } });
process.env.MAIL_UNSUBSCRIBE_KEY = JSON.stringify({ active: "test1", keys: { test1: randomBytes(32).toString("hex") } });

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
