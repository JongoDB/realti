import { beforeEach, describe, expect, it } from "vitest";
import { memberships, planEvents, plans, searches } from "../../lib/db/schema";
import { addressKey } from "../../lib/jurisdictions/model";
import { saveIntake } from "../../lib/plans/intake";
import { readIntakeView } from "../../lib/plans/read";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — intake scope and family access review", () => {
  beforeEach(resetApp);

  it("rejects a home from another search for both home-scoped saves and intake reads", async () => {
    const f = await commandFixture();
    const [otherSearch] = await f.db.insert(searches).values({ ownerUserId: f.people.family, name: "Other search" }).returning();
    await f.db.insert(memberships).values({ searchId: otherSearch.id, userId: f.people.buyer, role: "partner" });
    // Both searches are authorized: membership alone cannot authorize a home.
    expect(await saveIntake(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "home.well": true } })).toMatchObject({ ok: true });
    const [otherPlan] = await f.db.insert(plans).values({ searchId: otherSearch.id }).returning();
    const beforePlans = await f.db.select().from(plans);
    const beforeEvents = await f.db.select().from(planEvents);
    expect(await saveIntake(f.people.buyer, otherSearch.id, { mutationId: crypto.randomUUID(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "home.well": false } })).toEqual({ ok: false, code: "not_found" });
    expect(await readIntakeView(f.people.buyer, otherSearch.id, f.home.id)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(plans)).toEqual(beforePlans);
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
    expect(otherPlan.facts).toEqual({});
  });

  it("returns not_found for a family intake save and preserves facts and history", async () => {
    const f = await commandFixture();
    expect(await saveIntake(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), answers: { "household.firstTimeBuyer": false } })).toMatchObject({ ok: true });
    const beforePlans = await f.db.select().from(plans);
    const beforeEvents = await f.db.select().from(planEvents);
    expect(await saveIntake(f.people.family, f.search.id, { mutationId: crypto.randomUUID(), answers: { "household.firstTimeBuyer": true } })).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(plans)).toEqual(beforePlans);
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
  });
});
