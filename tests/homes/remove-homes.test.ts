import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, memberships } from "../../lib/db/schema";
import { deleteHomes, saveHome } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  let buyerId: string;
  let searchId: string;
  beforeEach(async () => {
    await resetApp();
    buyerId = (await insertUser("buyer@example.com")).id;
    const created = await createSearch(buyerId, "Remove homes");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    const realtor = await insertUser("agent@example.com");
    await getDb().insert(memberships).values({ searchId, userId: realtor.id, role: "realtor" });
  });
  async function home(slug: string) {
    const saved = await saveHome(buyerId, searchId, { url: `https://example.com/${slug}` });
    if (!saved.ok) throw new Error(saved.code);
    return saved.homeId;
  }
  it("Removing three homes removes two, keeps the one with a sent request, and reports one already removed.", async () => {
    const first = await home("first");
    const second = await home("second");
    const kept = await home("kept");
    const missing = crypto.randomUUID();
    expect((await applyOfferAction(buyerId, searchId, kept, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect((await applyOfferAction(buyerId, searchId, kept, "send")).ok).toBe(true);
    const result = await deleteHomes(buyerId, searchId, [first, second, kept, missing]);
    expect(result).toEqual({ ok: true, removed: [first, second].sort(), kept: [kept], missing: [missing] });
    expect(await getDb().select({ id: homes.id }).from(homes).where(eq(homes.searchId, searchId))).toEqual([{ id: kept }]);
  });
});
