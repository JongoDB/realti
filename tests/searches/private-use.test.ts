import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { searches } from "../../lib/db/schema";
import { privateUseForSearch } from "../../lib/plans/generation";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["uppercase", "padded"] as const)("private use accepts %s configured search IDs", async (variant) => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const searchId = "abcdef12-3456-4789-abcd-ef1234567890";
    await getDb().insert(searches).values({ id: searchId, ownerUserId: buyer.id, name: "Private search" });
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
    vi.stubEnv("RULES_ADMIN_EMAIL", " BUYER@Example.COM ");
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", variant === "uppercase" ? searchId.toUpperCase() : `  ${searchId}  `);
    expect(await getDb().transaction(tx => privateUseForSearch(tx, searchId))).toBe(true);
  });

  it("private use is off unless the configured search belongs to the admin", async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const other = await insertUser("other@example.com");
    const ids: string[] = [];
    for (const [actor, name] of [[buyer.id, "Lake"], [buyer.id, "City"], [other.id, "Other"]]) {
      const r = await createSearch(actor, name);
      if (!r.ok) throw new Error(r.code);
      ids.push(r.searchId);
    }
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
    vi.stubEnv("RULES_ADMIN_EMAIL", " BUYER@Example.COM ");
    // Capture the local fixture before mutating env: this tests the generation
    // policy's own fail-closed checks; hardening tests cover startup validation.
    const db = getDb();
    const check = (id: string) => db.transaction(tx => privateUseForSearch(tx, id));
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", "");
    expect(await check(ids[0])).toBe(false);
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", ids[0]);
    expect(await check(ids[0])).toBe(true);
    expect(await check(ids[1])).toBe(false);
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", ids[2]);
    expect(await check(ids[2])).toBe(false);
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", "not-a-uuid");
    expect(await check(ids[0])).toBe(false);
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", ids[0]);
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    expect(await check(ids[0])).toBe(false);
  });
});
