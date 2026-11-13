import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/property-facts.md — local fixture transport", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["production", "preview", ""])("refuses deployed E2E transport before any save: %s", async value => {
    const { propertyFactsDeps } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/property-facts-transport")>("../../app/s/[searchId]/homes/property-facts-transport");
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", value);
    await expect(propertyFactsDeps()).rejects.toThrow("local_e2e_only");
  });
  it("uses no fallback network for unknown fixture URLs", async () => {
    const { propertyFactsDeps } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/property-facts-transport")>("../../app/s/[searchId]/homes/property-facts-transport");
    vi.stubEnv("E2E", "1"); vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:54346/test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3326");
    const deps = await propertyFactsDeps();
    await expect(deps.fetchImpl!("https://unknown.example/path")).rejects.toThrow("unknown_property_facts_fixture");
  });
});

it("bundles the guarded E2E transport without importing any files under tests/", async () => {
  const { build } = await import("esbuild");
  const result = await build({ entryPoints: ["app/s/[searchId]/homes/e2e-property-facts-fetch.ts"], bundle: true, platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs).filter(path => path.startsWith("tests/"))).toEqual([]);
});

it("loads the source catalog without bundling all county radon rows for metadata", async () => {
  const { build } = await import("esbuild");
  const result = await build({ entryPoints: ["lib/property-facts/sources.ts"], bundle: true, platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs)).not.toContain("data/property-facts/radon.json");
  expect(Object.keys(result.metafile!.inputs)).not.toContain("data/property-facts/wildfire.json");
});
