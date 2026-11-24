import { afterEach, describe, expect, it, vi } from "vitest";
import { version } from "../../package.json";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("../../scripts/build-version", async importOriginal => {
  const original = await importOriginal<typeof import("../../scripts/build-version")>();
  return { ...original, buildVersion: (...args: Parameters<typeof original.buildVersion>) => { calls.push("version"); return original.buildVersion(...args); } };
});
vi.mock("../../lib/env-schema", async importOriginal => {
  const original = await importOriginal<typeof import("../../lib/env-schema")>();
  return { ...original, parseEnv: (...args: Parameters<typeof original.parseEnv>) => { calls.push("validation"); return original.parseEnv(...args); } };
});

function deployed() {
  calls.length = 0;
  vi.stubEnv("VERCEL_ENV", "preview"); vi.stubEnv("E2E", undefined); vi.stubEnv("E2E_AUTH_LIMITS", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com"); vi.stubEnv("AUTH_RESEND_KEY", "fixture-key");
  vi.stubEnv("SIGNUP_ALLOWLIST", "fixture@example.com"); vi.stubEnv("REALTI_COMMIT", "abc1234567890");
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("docs/specs/ci-hardening.md · RLT-28 version/config integration", () => {
  it("computes the public version before successful core validation", async () => {
    deployed();
    const { default: config } = await import("../../next.config");
    expect(calls).toEqual(["version", "validation"]);
    expect(config.env).toEqual({ REALTI_VERSION: version, REALTI_COMMIT: "abc1234", REALTI_ENVIRONMENT: "preview" });
  });

  it("still rejects invalid core env after version generation", async () => {
    deployed(); vi.stubEnv("BETTER_AUTH_URL", undefined);
    await expect(import("../../next.config")).rejects.toThrow("BETTER_AUTH_URL");
    expect(calls).toEqual(["version", "validation"]);
  });
});
