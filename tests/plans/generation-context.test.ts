import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { generatePlan } from "@/lib/plans/generation";
import { saveIntake, usePlanHome as selectPlanHome } from "@/lib/plans/intake";
import { homes, planStepOrigins, steps } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { contextKey } from "@/lib/plans/proposals";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const mutation = () => ({ mutationId: crypto.randomUUID() });
describe("docs/specs/plan.md — reviewed national and home gap scopes", () => {
  beforeEach(resetApp);
  it("Build without a home → save facts → A → B never duplicates a displayed Ask or the financing question", async () => {
    const f = await commandFixture();
    const [b] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/b", canonicalUrl: "https://example.com/b", savedByUserId: f.people.buyer, addressLine: "2 Main St" }).returning();
    const selected = [];
    for (const home of [f.home, b]) {
      const [resolved] = await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, home.id)).returning();
      selected.push(resolved);
    }
    const financing = "Not on file: confirm financing type with your lender.";
    async function assertShown(home: typeof f.home | null) {
      const rows = await f.db.select({ step: steps, origin: planStepOrigins }).from(steps).innerJoin(planStepOrigins, eq(steps.id, planStepOrigins.stepId));
      const shown = rows.filter(row => ["household", contextKey(home)].includes(row.origin.contextKey));
      expect(new Set(shown.map(row => row.origin.semanticKey)).size).toBe(shown.length);
      expect(new Set(shown.map(row => row.step.title)).size).toBe(shown.length);
      expect(rows.filter(row => row.step.title === financing)).toEqual([expect.objectContaining({ origin: expect.objectContaining({ contextKey: "household" }) })]);
      return shown;
    }
    expect(await generatePlan(f.people.buyer, f.search.id, mutation())).toMatchObject({ ok: true });
    expect(await assertShown(null)).toHaveLength(5);
    await saveIntake(f.people.partner, f.search.id, { ...mutation(), answers: { "household.homeToSell": false } });
    await assertShown(null);
    for (const home of selected) {
      expect(await selectPlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
      await assertShown(home);
    }
  });
  it("a home without resolved state materializes only national work and the household financing Ask", async () => {
    const f = await commandFixture();
    await selectPlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) });
    const rows = await f.db.select().from(planStepOrigins);
    expect(rows).toHaveLength(5);
    expect(rows.every(row => row.contextKey === "household")).toBe(true);
  });
});
