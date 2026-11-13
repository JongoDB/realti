import { describe, expect, test, vi } from "vitest";

describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 concurrency runtime", () => {
  test("imports server-only application modules without a React server loader", async () => {
    const { publicAddress } = await import("../../../lib/state-rules/source-preflight");
    expect(publicAddress("127.0.0.1")).toBe(false);
    expect(process.env.AUTH_SECRET).toBeTruthy();
    expect(process.env.BETTER_AUTH_URL).toBeTruthy();
    expect(process.env.EMAIL_FROM).toBeTruthy();
  });

  test("blocks an unexpected fetch before it reaches the network", async () => {
    await expect(fetch("https://unexpected-fixture.invalid/")).rejects.toThrow("unexpected_test_network_request");
    // This is the intentional guard probe; all application tests retain the afterEach assertion.
    const { unexpectedFetch } = await import("../setup");
    expect(unexpectedFetch).toHaveBeenCalledOnce();
    vi.mocked(unexpectedFetch).mockClear();
  });
});
