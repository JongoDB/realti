import { beforeEach, describe, expect, it } from "vitest";
import { plans } from "../../lib/db/schema";
import { updatePlanFacts } from "../../lib/plans/commands";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

describe("docs/specs/plan.md — household facts intake (RLT-44)", () => {
  beforeEach(resetApp);

  it("every fact writer records provenance and unknown is not false", async () => {
    const { db, people, search } = await commandFixture();
    expect(await updatePlanFacts(people.partner, search.id, {
      financing_type: "cash", first_time_buyer: null, home_to_sell: false,
    })).toMatchObject({ ok: true });
    const [plan] = await db.select().from(plans);
    const intake = (plan.facts as Record<string, any>).intake;
    expect(intake).toBeDefined();
    expect(intake.household["household.financing"]).toMatchObject({
      value: "cash", provenance: "household_confirmed", recordedByUserId: people.partner,
    });
    expect(intake.household["household.financing"].asOf).toEqual(expect.any(String));
    expect(intake.household["household.homeToSell"].value).toBe(false);
    expect(intake.household["household.firstTimeBuyer"]).toBeUndefined();
    expect(plan.facts.first_time_buyer).not.toBe(false);
  });
});
