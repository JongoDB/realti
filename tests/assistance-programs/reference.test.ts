import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { homes, planEvents, plans } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { readPlanScreen } from "@/lib/plans/screen";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const checkedAt = "2026-11-26";
const notice = "You may qualify — check with PHFA or a participating lender. Realti has not checked eligibility.";

describe("docs/specs/cash-to-close.md — RLT-49 public assistance reference", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T13:00:00Z"));
    await resetApp();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("County limits show both income bands without collecting household size.", async () => {
    const f = await commandFixture();
    const lookup = { ...newLookup(Date.now()), status: "partial" as const, resolvedAt: new Date().toISOString() };
    await f.db.update(homes).set({
      jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42",
      countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: lookup,
    }).where(eq(homes.id, f.home.id));
    const before = await Promise.all([f.db.select().from(plans), f.db.select().from(planEvents)]);
    const result = await readPlanScreen(f.people.buyer, f.search.id, f.home.id);
    expect(result).toMatchObject({ ok: true, mode: "preview", assistanceReference: {
      state: "PA", noHome: false, eligibilityNotice: notice, automation: "disabled",
      county: { countyFips: "42101", name: "Philadelphia", effectiveFrom: "2026-07-01", checkedAt,
        limits: { purchasePriceLimitCents: 73_060_000, incomeLimitOneTwoCents: 14_720_000, incomeLimitThreePlusCents: 17_170_000 },
        sources: expect.arrayContaining([
          expect.objectContaining({ url: "https://www.phfa.org/forms/sellersguide/appendices/a.pdf", locator: expect.stringContaining("Philadelphia"), checkedAt, effectiveOn: "2026-07-01" }),
          expect.objectContaining({ url: "https://pm.phfa.org/forms/sellersguide/appendices/a.pdf", checkedAt, effectiveOn: "2026-07-01" }),
        ]),
      },
    } });
    if (!result.ok || result.mode !== "preview") throw new Error("Expected public preview");
    const row = result.preview.steps.find(step => step.reference === "assistance");
    expect(row, "canonical assistance is linked to the public reference").toBeDefined();
    expect(row?.reason).not.toContain("Programs: Not on file");
    const reference = "assistanceReference" in result ? result.assistanceReference : undefined;
    for (const key of ["income", "householdSize", "creditScore", "assets", "personalResult", "eligible", "score", "matchedCount"]) {
      expect(reference).not.toHaveProperty(key);
    }
    expect(await Promise.all([f.db.select().from(plans), f.db.select().from(planEvents)])).toEqual(before);
  });
  it("keeps the real TX national assistance reason neutral when no catalog exists",async()=>{
    const f=await commandFixture();
    const lookup={...newLookup(Date.now()),status:"partial" as const,resolvedAt:new Date().toISOString()};
    await f.db.update(homes).set({jurisdictionAddressKey:addressKey(f.home),jurisdictionState:"TX",stateFips:"48",countyFips:"48453",countyName:"Travis",jurisdictionLookup:lookup}).where(eq(homes.id,f.home.id));
    const result=await readPlanScreen(f.people.buyer,f.search.id,f.home.id);
    if(!result.ok||result.mode!=="preview")throw new Error("Expected public preview");
    const row=result.preview.steps.find(step=>step.reference==="assistance");
    expect(row?.reason).toBe("Review published homebuyer assistance references with your lender. Realti has not checked eligibility.");
    expect(row?.reason).not.toContain("Programs: Not on file");
    expect(result.assistanceReference).toMatchObject({state:"TX",automation:null,programs:[]});
  });
});
