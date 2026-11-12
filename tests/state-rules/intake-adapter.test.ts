import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { homes, plans } from "../../lib/db/schema";
import { currentJurisdictions, addressKey, newLookup } from "../../lib/jurisdictions/model";
import { saveIntake } from "../../lib/plans/intake";
import { updatePlanFacts } from "../../lib/plans/commands";
import { toRulesFacts } from "../../lib/state-rules/intake-adapter";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

describe("docs/specs/plan.md and docs/specs/state-rules.md — Applies when intake adapter amendment", () => {
  beforeEach(resetApp);
  it("Plan-wide well and septic no longer map to national home keys, and combined HOA proves neither", async () => {
    const f = await commandFixture();
    const legacy = { financing_type: "cash" as const, first_time_buyer: false, home_to_sell: false, well: true, septic: false, hoa_or_condo: true };
    expect(toRulesFacts(legacy, f.home)).toEqual({});
    await updatePlanFacts(f.people.buyer, f.search.id, legacy);
    const [stored] = await f.db.select().from(plans);
    const mapped = toRulesFacts(stored.facts, f.home);
    expect(mapped).toMatchObject({ "household.financing": { value: "cash" }, "household.firstTimeBuyer": { value: false } });
    for (const key of ["home.well", "home.septic", "home.hoa", "home.condo"]) expect(mapped).not.toHaveProperty(key);
    expect(toRulesFacts({ ...stored.facts, financing_type: "va" }, f.home)).not.toHaveProperty("household.financing");
  });
  it("projects only current CORE Census jurisdictions with their resolution time, never entered location or listing type", async () => {
    const f = await commandFixture();
    const [home] = await f.db.update(homes).set({ propertyType: "condo", jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia County", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: "2026-01-01T00:00:00.000Z" } }).where(eq(homes.id, f.home.id)).returning();
    expect(currentJurisdictions(home).jurisdictionState).toBe("PA");
    const mapped = toRulesFacts({}, home);
    expect(mapped["home.state"]).toEqual({ value: "PA", provenance: "census", asOf: "2026-01-01T00:00:00.000Z" });
    expect(mapped).not.toHaveProperty("home.propertyType");
    expect(mapped).not.toHaveProperty("home.condo");
    expect(toRulesFacts({}, { ...home, addressLine: "An older writer changed this address" })).not.toHaveProperty("home.state");
    const result = await saveIntake(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), contextHomeId: home.id, addressKey: addressKey(home), answers: { "home.propertyType": "condo", "home.units": 1 } });
    expect(result.ok).toBe(true);
    const [plan] = await f.db.select().from(plans);
    expect(toRulesFacts(plan.facts, home)["home.propertyType"]).toMatchObject({ value: "condo", provenance: "household_confirmed" });
  });
});
