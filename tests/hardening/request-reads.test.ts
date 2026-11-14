import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireMember, requireRenderMember } from "../../lib/authz";
import { memberships } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

// Same complete, test-only deployed fixture as the RLT-28 env contract tests.
const deployedEnv = {
  DATABASE_URL: "postgresql://fixture:fixture@db.example.com/realti_fixture",
  AUTH_SECRET: "short",
  BETTER_AUTH_URL: "https://app.example.com",
  SIGNUP_ALLOWLIST: "member@example.com",
  AUTH_RESEND_KEY: "fixture-key",
  EMAIL_FROM: "Realti <noreply@example.com>",
  MAIL_HASH_KEY: JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } }),
  MAIL_UNSUBSCRIBE_KEY: JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } }),
};
function configEnv(environment: string) {
  for (const [name, value] of Object.entries(deployedEnv)) vi.stubEnv(name, value);
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("E2E", undefined);
  vi.stubEnv("E2E_AUTH_LIMITS", undefined);
}
function noQueryLoaders(config: typeof import("../../next.config").default) {
  expect(config.turbopack?.rules?.["client.ts"]).toBeUndefined();
  expect(config.turbopack?.rules?.["resolve-home.ts"]).toBeUndefined();
  expect(config.turbopack?.rules?.["page.tsx"]).toBeUndefined();
}

describe("docs/specs/ci-hardening.md · RLT-31 role policies and fixture boundary", () => {
  beforeEach(resetApp);
  it("each allowlist is evaluated independently and mutation authorization reads current rows", async () => {
    const { db } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const search = await createSearch(buyer.id, "Policies");
    if (!search.ok) throw new Error(search.code);
    await db.insert(memberships).values({ searchId: search.searchId, userId: partner.id, role: "partner" });
    expect(await requireRenderMember(partner.id, search.searchId, ["partner"])).toMatchObject({ ok: true, role: "partner" });
    expect(await requireRenderMember(partner.id, search.searchId, ["buyer"])).toEqual({ ok: false, code: "forbidden" });
    expect(await requireRenderMember(partner.id, search.searchId, ["partner"])).toMatchObject({ ok: true });
    await db.delete(memberships);
    expect(await requireMember(partner.id, search.searchId)).toEqual({ ok: false, code: "not_found" });
  });
  it("the query loader is absent in ordinary builds", async () => {
    vi.stubEnv("E2E", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    try {
      vi.resetModules();
      const { default: config } = await import("../../next.config");
      noQueryLoaders(config);
    } finally { vi.unstubAllEnvs(); }
  });
  it.each(["production", "preview"])("the query loader is absent in valid deployed builds (%s)", async deployed => {
    configEnv(deployed);
    try {
      vi.resetModules();
      const { default: config } = await import("../../next.config");
      noQueryLoaders(config);
    } finally { vi.unstubAllEnvs(); }
  });
  it.each(["", "production", "preview"])("deployed E2E is rejected without printing values (%s)", async deployed => {
    configEnv(deployed);
    vi.stubEnv("E2E", "1");
    try {
      vi.resetModules();
      const error = await import("../../next.config").then(() => undefined, (caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toContain("E2E: is local only");
      for (const value of Object.values(deployedEnv)) expect(message).not.toContain(value);
      expect(error).not.toHaveProperty("cause");
      expect(error).not.toHaveProperty("issues");
    } finally { vi.unstubAllEnvs(); }
  });
});
