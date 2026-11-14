import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { loadSearchCards } from "../../app/searches/cards";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { homes, memberships, participants } from "../../lib/db/schema";
import { createDeal } from "../../lib/deals/commands";
import { createSearch } from "../../lib/searches/create-search";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  beforeEach(resetApp);

  it("batches two realtor searches into one read-only Participant query and warns only for active participation", async () => {
    const f = await commandFixture();
    const second = await createSearch(f.people.buyer, "No active participation");
    if (!second.ok) throw new Error(second.code);
    await f.db.insert(memberships).values({ searchId: second.searchId, userId: f.people.agent, role: "realtor" });
    const active = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    const [secondHome] = await f.db.insert(homes).values({
      searchId: second.searchId, source: "other", sourceUrl: "https://example.com/second",
      canonicalUrl: "https://example.com/second", savedByUserId: f.people.buyer,
    }).returning();
    const removed = await createDeal(f.people.buyer, second.searchId, { homeId: secondHome.id, effectiveOn: "2026-11-01" });
    if (!active.ok || !removed.ok) throw new Error("Expected fixture Deals");
    await f.db.update(participants).set({ removedAt: new Date() })
      .where(and(eq(participants.dealId, removed.dealId), eq(participants.userId, f.people.agent)));
    // Someone else's active participation must not warn this viewer.
    await f.db.insert(participants).values({ dealId: removed.dealId, userId: f.people.lender, role: "lender" });
    const queries: string[] = [];
    const logged = drizzle((f.db as unknown as { $client: PGlite }).$client, {
      schema, logger: { logQuery(query) { queries.push(query); } },
    });
    setTestDb(logged as unknown as AppDatabase);
    try {
      const cards = await loadSearchCards([
        { searchId: f.search.id, name: f.search.name, role: "realtor" },
        { searchId: second.searchId, name: "No active participation", role: "realtor" },
      ], f.people.agent);
      expect(cards.map(card => ({ searchId: card.searchId, onDeal: card.onDeal }))).toEqual([
        { searchId: f.search.id, onDeal: true },
        { searchId: second.searchId, onDeal: false },
      ]);
      expect(queries.filter(query => /from "participants"/i.test(query))).toHaveLength(1);
      expect(queries.length).toBeGreaterThan(0);
      expect(queries.every(query => /^\s*select\b/i.test(query))).toBe(true);
    } finally {
      setTestDb(f.db);
    }
  });
});
