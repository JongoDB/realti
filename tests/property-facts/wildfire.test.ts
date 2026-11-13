import { describe, expect, it } from "vitest";
import { nationalSources } from "../../lib/property-facts/sources";
import type { PropertyFactsContext, SourceDependencies } from "../../lib/property-facts/model";

const context: PropertyFactsContext = { addressKey: "private", censusAddressKey: "private", state: "DC", stateFips: "11", point: null, countyFips: "11001", countyName: "District of Columbia", tractGeoid: null, placeGeoid: null, subdivisionGeoid: null, resolvedAt: null, benchmark: null, vintage: null, censusPending: false };

describe("docs/specs/property-facts.md — USFS wildfire", () => {
  it("USFS burn probability distinguishes DC blank from true zero (synthetic zero row)", async () => {
    const source = nationalSources.find(source => source.id === "usfs.wildfire")!;
    const deps: SourceDependencies = { now: () => Date.parse("2026-11-12T12:00:00Z"), deadline: Infinity,
      fetchImpl: async () => { throw new Error("offline_source_must_not_fetch"); },
      datasets: async () => ({ rows: [{ countyFips: "11001", meanAnnualBurnProbability: null }, { countyFips: "01001", meanAnnualBurnProbability: 0 }] }),
    };
    const blank = await source.load(context, deps);
    expect(blank.facts["wildfire.burnProbability"]?.value ?? null).toBeNull();
    const zero = await source.load({ ...context, countyFips: "01001" }, deps);
    expect(zero.facts["wildfire.burnProbability"]?.value).toBe(0);
  });
});
