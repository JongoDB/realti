import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/property-facts.md — RLT-113 browser catalog fixture guard", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it.each(["production", "preview", ""])("a deployed %s build ignores fixture overrides even when E2E is set", async deployed => {
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", deployed); vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    expect(config.turbopack?.rules?.["lib/property-facts/sources.ts"]).toBeUndefined();
  });
  it("ordinary production builds keep the production source catalog", async () => {
    vi.stubEnv("E2E", undefined); vi.stubEnv("VERCEL_ENV", undefined); vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    expect(config.turbopack?.rules?.["lib/property-facts/sources.ts"]).toBeUndefined();
  });
  it("local E2E builds explicitly enable their polling fixture catalog", async () => {
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", undefined);
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    expect(config.turbopack?.rules?.["lib/property-facts/sources.ts"]).toEqual({ loaders: ["./tests/ui/property-facts-catalog-loader.cjs"], as: "*.js" });
  });
});
