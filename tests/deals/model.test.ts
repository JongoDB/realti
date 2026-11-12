import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { requirePlanAccess } from "../../lib/authz";
import { createDeal, terminateDeal } from "../../lib/deals/commands";
import { deals, plans } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { commandFixture } from "./command-fixtures";

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it("ensures one Plan on every authorized Plan request and preserves successive contracts", async () => {
    const { db, people, search, home } = await commandFixture();
    expect(await db.select().from(plans)).toEqual([]); // Legacy INSERT does no Plan work.
    const requests = await Promise.all(Array.from({ length: 4 }, () => requirePlanAccess(people.buyer, search.id)));
    expect(requests.every(r => r.ok)).toBe(true);
    const [plan] = await db.select().from(plans);
    expect(plan.createdAt).toEqual(search.createdAt);
    expect(await db.select().from(plans)).toHaveLength(1);
    const input = { homeId: home.id, effectiveOn: "2026-11-01" };
    const first = await createDeal(people.buyer, search.id, input);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.code);
    expect(await terminateDeal(people.buyer, search.id, first.dealId, "2026-11-02")).toMatchObject({ ok: true });
    const second = await createDeal(people.buyer, search.id, input);
    expect(second).toMatchObject({ ok: true });
    if (!second.ok) throw new Error(second.code);
    expect(second.dealId).not.toBe(first.dealId);
    expect(await db.select().from(deals).where(eq(deals.planId, plan.id))).toHaveLength(2);
    expect(await db.select().from(plans)).toEqual([plan]);
    const freshBuyer = await insertUser("fresh@example.com");
    const fresh = await createSearch(freshBuyer.id, "New code");
    if (!fresh.ok) throw new Error(fresh.code);
    expect(await db.select().from(plans).where(eq(plans.searchId, fresh.searchId))).toHaveLength(1);
  });
});
