import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/deal-model.md — Census E2E transport boundary", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["production", "preview", ""])("rejects E2E fixtures whenever VERCEL_ENV is set: %s", async deployed => {
    const { censusFetch } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/census-transport")>("../../app/s/[searchId]/homes/census-transport");
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", deployed);
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:54342/test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3322");
    await expect(censusFetch()).rejects.toThrow("local_e2e_only");
  });
  it.each(["DATABASE_URL", "BETTER_AUTH_URL"])("requires loopback inputs for local E2E: %s", async remote => {
    const { censusFetch } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/census-transport")>("../../app/s/[searchId]/homes/census-transport");
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:54342/test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3322");
    vi.stubEnv(remote, remote === "DATABASE_URL" ? "postgresql://test:test@example.com/test" : "https://example.com");
    await expect(censusFetch()).rejects.toThrow("local_e2e_only");
  });
  it("selects fixtures only for local E2E and keeps test-folder imports out of the app transport", async () => {
    const { censusFetch } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/census-transport")>("../../app/s/[searchId]/homes/census-transport");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("E2E", undefined);
    expect(await censusFetch()).toBeUndefined();
    vi.stubEnv("E2E", "1");
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:54342/test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3322");
    expect(await censusFetch()).toBeTypeOf("function");
    const source = await readFile("app/s/[searchId]/homes/e2e-census-fetch.ts", "utf8");
    expect(source).not.toMatch(/from\s+["'][^"']*tests\//);
  });
  it("rejects PostgreSQL query parameters that override the loopback authority", async () => {
    const { censusFetch } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/census-transport")>("../../app/s/[searchId]/homes/census-transport");
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost/test?host=example.com");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3322");
    await expect(censusFetch()).rejects.toThrow("local_e2e_only");
  });

});
