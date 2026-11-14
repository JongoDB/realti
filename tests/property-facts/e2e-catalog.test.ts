import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/property-facts.md and docs/specs/ci-hardening.md · RLT-28 — RLT-113 browser catalog fixture guard", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it.each(["production", "preview", ""])("a deployed %s build refuses E2E fixture overrides", async deployed => {
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", deployed); vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    await expect(import("../../next.config")).rejects.toThrow("E2E");
  });
  it("ordinary production builds keep the production source catalog", async () => {
    vi.stubEnv("E2E", undefined); vi.stubEnv("VERCEL_ENV", undefined); vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    expect(config.turbopack?.rules?.["sources.ts"]).toBeUndefined();
  });
  it("local E2E builds explicitly enable their polling fixture catalog", async () => {
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", undefined);
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    const rule = config.turbopack?.rules?.["sources.ts"];
    expect(rule).toEqual({
      condition: { all: [{ not: "foreign" }, { path: expect.any(RegExp) }] },
      loaders: ["./tests/ui/property-facts-catalog-loader.cjs"], as: "*.js",
    });
    const path = (rule as { condition: { all: [unknown, { path: RegExp }] } }).condition.all[1].path;
    expect(path.test("lib/property-facts/sources.ts")).toBe(true);
    expect(path.test("/lib/property-facts/sources.ts")).toBe(true);
    expect(path.test("lib/state-rules/sources.ts")).toBe(false);
    expect(path.test("lib/other/sources.ts")).toBe(false);
  });
});
