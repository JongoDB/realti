import { describe, expect, it, vi } from "vitest";
import pa from "../../data/property-facts/registrations/PA.json";
import { registrationSchema, type PropertyFactsContext } from "../../lib/property-facts/model";
import { coverageMatches, registeredSources } from "../../lib/property-facts/sources";

const context: PropertyFactsContext = { situs: null, addressKey: "a", censusAddressKey: "a", state: "PA", stateFips: "42", point: null, countyFips: "42101", countyName: null, tractGeoid: null, placeGeoid: "4260000", subdivisionGeoid: null, resolvedAt: null, benchmark: null, vintage: null, censusPending: false };
describe("docs/specs/property-facts.md — RLT-53 reviewed registration", () => {
  it("validates the shipped PA pack and leaves national facts when optional data is removed", () => {
    const pack = registrationSchema.parse(pa);
    const mine = pack.sources.find(source => source.id === "pa.mine")!;
    expect(mine).toMatchObject({ coverage: { state: "PA" }, program: { coverageCents: 15000000, annualPremiumCents: 4125, verifiedAt: "2026-11-12" } });
    expect(registeredSources([]).some(source => source.id === "pa.mine")).toBe(false);
    expect(registeredSources([]).some(source => source.id === "regrid")).toBe(true);
    const registered = registeredSources().find(source => source.id === "pa.mine")!;
    expect(coverageMatches(registered.coverage, context)).toBe(true);
    for (const state of ["MD", "NC", "TX", null]) expect(coverageMatches(registered.coverage, { ...context, state })).toBe(false);
  });
  it("matches county and place selectors conjunctively and invalidates only the changed source data", () => {
    const coverage = { state: "PA", countyFips: ["42101"], placeGeoids: ["4260000"] };
    expect(coverageMatches(coverage, context)).toBe(true);
    for (const change of [{ countyFips: "42003" }, { placeGeoid: "4200001" }, { countyFips: null }, { placeGeoid: null }]) expect(coverageMatches(coverage, { ...context, ...change })).toBe(false);
    const updated = structuredClone(pa);
    updated.sources[0].program!.annualPremiumCents++;
    const original = registeredSources([pa]);
    const revised = registeredSources([updated]);
    expect(original.find(source => source.id === "pa.mine")!.datasetVersion).not.toBe(revised.find(source => source.id === "pa.mine")!.datasetVersion);
    expect(original.filter(source => source.id !== "pa.mine").map(source => ({ ...source, load: undefined }))).toEqual(revised.filter(source => source.id !== "pa.mine").map(source => ({ ...source, load: undefined })));
  });
  it("rejects unknown fields, executable coverage, duplicate sources, bad geography and mismatched adapters", () => {
    const mine = pa.sources[0];
    for (const change of [
      { unknown: true }, { sources: [{ ...mine, program: undefined }] }, { sources: [mine, mine] }, { sources: [{ ...mine, adapterId: "pa.opa" }] },
      { sources: [{ ...mine, factKeys: ["pa.opa"] }] }, { sources: [{ ...mine, coverage: { state: "PA", condition: "true" } }] },
      { sources: [{ ...mine, coverage: { state: "PA", countyFips: ["101"] } }] },
      { sources: [{ ...mine, coverage: { state: "PA", countyFips: ["24001"] } }] },
      { sources: [{ ...mine, program: { ...mine.program, schoolRating: 1 } }] },
    ]) expect(registrationSchema.safeParse({ ...pa, ...change }).success).toBe(false);
  });

  it("invalid optional registration data leaves national sources available and logs only a static code", () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const broken = { ...pa, sources: [{ ...pa.sources[0], sourceUrl: "private invalid source payload" }] };
    try {
      expect(() => registeredSources([broken])).not.toThrow();
      expect(registeredSources([broken])).toEqual(registeredSources([]));
      expect(log).toHaveBeenCalledWith(JSON.stringify({ status: "disabled", errorCode: "property_facts_registration_invalid" }));
      expect(JSON.stringify(log.mock.calls)).not.toContain("private invalid source payload");
    } finally { log.mockRestore(); }
  });
});
