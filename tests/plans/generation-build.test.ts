import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { generatePlan } from "@/lib/plans/generation";
import { saveIntake } from "@/lib/plans/intake";
import { updatePlanFacts } from "@/lib/plans/commands";
import { planEvents, planStepOrigins, steps } from "@/lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const mutation = () => ({ mutationId: crypto.randomUUID() });
describe("docs/specs/plan.md — explicit first build", () => {
  beforeEach(resetApp);
  it("Refresh cannot perform the first build", async () => {
    const f = await commandFixture();
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
  it("intake only saves facts before Build, then synchronizes a durably built Plan even if its Steps were removed", async () => {
    const f = await commandFixture();
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), answers: { "household.homeToSell": false } })).toMatchObject({ ok: true });
    expect(await updatePlanFacts(f.people.partner, f.search.id, { first_time_buyer: false })).toMatchObject({ ok: true });
    expect(await f.db.select().from(steps)).toEqual([]);
    expect((await f.db.select().from(planEvents)).map(row => row.event)).toEqual(["plan.facts_saved", "plan.facts_saved"]);
    expect(await generatePlan(f.people.buyer, f.search.id, mutation())).toMatchObject({ ok: true });
    const [initial] = await f.db.select().from(steps);
    expect(initial).toBeDefined();
    await f.db.delete(steps).where(eq(steps.planId, initial.planId));
    expect(await f.db.select().from(planStepOrigins)).toEqual([]);
    expect(await saveIntake(f.people.partner, f.search.id, { ...mutation(), answers: { "household.financing": "conventional" } })).toMatchObject({ ok: true });
    expect((await f.db.select().from(planStepOrigins)).find(row => row.semanticKey === "preapproval")).toBeDefined();
  });
});
