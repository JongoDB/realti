import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireMember, requireRenderMember } from "../../lib/authz";
import { memberships } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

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
  it.each([undefined, "", "production", "preview"])("the query loader is absent in ordinary or deployed builds (%s)", async deployed => {
    vi.stubEnv("E2E", deployed === undefined ? undefined : "1");
    vi.stubEnv("VERCEL_ENV", deployed);
    try {
      vi.resetModules();
      const { default: config } = await import("../../next.config");
      expect(config.turbopack?.rules?.["client.ts"]).toBeUndefined();
      expect(config.turbopack?.rules?.["resolve-home.ts"]).toBeUndefined();
      expect(config.turbopack?.rules?.["page.tsx"]).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });
});
