import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { privateUseForSearch } from "../../lib/plans/generation";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  afterEach(() => vi.unstubAllEnvs());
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
    const check = (id: string) => getDb().transaction(tx => privateUseForSearch(tx, id));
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
