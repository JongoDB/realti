import { describe, expect, it } from "vitest";
import { statePackSchema, type StatePack, type Tax } from "@/lib/state-rules/model";
import { calculateTax, combineTaxes } from "@/lib/state-rules/taxes";
import { citation, confirmed, mdPack, rule, tax, taxPack } from "../fixtures/state-packs/builders";
const inputs = () => ({ "money.consideration": confirmed(40_000_000, "professional_confirmed"), "events.closing": confirmed({ on: "2026-11-12", at: null, zone: null }), "home.state": confirmed("PA"), "home.countyFips": confirmed("42003", "census"), "home.placeGeoid": confirmed("4261000", "census") });
function effect(p: StatePack, index = 0): Tax { const effect = p.rules[index].effect; if (effect.kind !== "tax") throw new Error("Expected tax"); return effect; }
function syntheticPack() {
  const p = taxPack();
  const countyScope = { state: "PA", countyFips: "42003" };
  const cityScope = { state: "PA", placeGeoid: "4261000" };
  p.rules.push(rule("PA.county.tax", tax("PA.county.transfer", { scope: countyScope, formula: { kind: "perUnit", unitCents: 50_000, chargeCents: 200, roundUnits: "up" }, customarySplit: { buyerNumerator: 1, sellerNumerator: 0, denominator: 1, remainderTo: "seller" } }), { scope: countyScope, effectiveAt: { eventKey: "events.closing" }, topic: "taxes" }));
  p.rules.push(rule("PA.city.tax", tax("PA.city.transfer", { scope: cityScope, formula: { kind: "rate", numerator: 1, denominator: 200 } }), { scope: cityScope, effectiveAt: { eventKey: "events.closing" }, topic: "taxes" }));
  return statePackSchema.parse(p);
}
describe("docs/specs/state-rules.md: fees and tax components", () => {
  it("synthetic $7,600 example allocates $4,600 buyer/$3,000 seller and attested waiver only changes state", () => {
    const p = syntheticPack(), f = inputs();
    const lines = p.rules.map((_, i) => calculateTax(p, effect(p, i), f));
    expect(combineTaxes(p, lines, f)).toMatchObject({ totalCents: 760_000, buyerCents: 460_000, sellerCents: 300_000 });
    const eligible = { ...f, "household.firstTimeBuyer": confirmed(true), "taxAttestations.firstTime": confirmed("eligible", "professional_confirmed") };
    expect(combineTaxes(p, p.rules.map((_, i) => calculateTax(p, effect(p, i), eligible)), eligible)).toMatchObject({ totalCents: 360_000, buyerCents: 260_000, sellerCents: 100_000 });
  });
  it("MD eligible $400,000 consideration has $1,000 tax paid entirely by seller", () => {
    const p = statePackSchema.parse(mdPack());
    const f = { "money.consideration": confirmed(40_000_000), "terms.improvedResidential": confirmed(true), "household.primaryResidence": confirmed(true), "taxAttestations.mdFirstTimeBuyer": confirmed("eligible", "professional_confirmed") };
    expect(calculateTax(p, effect(p), f)).toMatchObject({ ordinaryCents: 200_000, amountCents: 100_000, buyerCents: 0, sellerCents: 100_000, allocationBasis: "statutory" });
    const unknown = calculateTax(p, effect(p), { ...f, "taxAttestations.mdFirstTimeBuyer": confirmed("unknown", "professional_confirmed") });
    expect(unknown).toMatchObject({ amountCents: 200_000, buyerCents: 100_000, sellerCents: 100_000, possible: [{ amountCents: 100_000, buyerCents: 0, sellerCents: 100_000, confirmed: false }] });
  });
  it("an agreement cannot override mandatory liability and produces an allocation gap", () => {
    const p = statePackSchema.parse(mdPack()), t = { ...effect(p), negotiatedBuyerBpsFact: "terms.stateBuyerBps" };
    const result = calculateTax(p, t, { "money.consideration": confirmed(40_000_000), "terms.improvedResidential": confirmed(true), "household.primaryResidence": confirmed(true), "taxAttestations.mdFirstTimeBuyer": confirmed("eligible", "professional_confirmed"), "terms.stateBuyerBps": confirmed(2500) });
    expect(result).toMatchObject({ amountCents: 100_000, buyerCents: null, sellerCents: null, statutoryLiability: { split: { buyerNumerator: 0 } } });
    expect(result.gaps.join(" ")).toMatch(/Ask your title|ask your title/);
  });
  it("negotiated allocation affects only the referenced component; unconfirmed/invalid values are gaps", () => {
    const p = syntheticPack(), f = { ...inputs(), "terms.stateBuyerBps": confirmed(2500) };
    expect(calculateTax(p, effect(p), f)).toMatchObject({ buyerCents: 100_000, sellerCents: 300_000, allocationBasis: "negotiated" });
    expect(calculateTax(p, effect(p, 2), f)).toMatchObject({ buyerCents: 100_000, sellerCents: 100_000, allocationBasis: "customary" });
    for (const value of [10001, "2500"]) expect(calculateTax(p, effect(p), { ...inputs(), "terms.stateBuyerBps": confirmed(value) }).buyerCents).toBeNull();
    expect(calculateTax(p, effect(p), { ...inputs(), "terms.stateBuyerBps": confirmed(2500, "census") }).buyerCents).toBeNull();
  });
  it("two applicable exemptions create a gap rather than stacking", () => {
    const p = statePackSchema.parse(taxPack());
    p.facts.push({ key: "taxAttestations.second", type: "enum", values: ["eligible", "ineligible", "unknown"], label: "Second exemption", askRole: "title" });
    const t = effect(p); t.exemptions.push({ ...t.exemptions[0], exemptionId: "second" });
    const result = calculateTax(p, t, { ...inputs(), "household.firstTimeBuyer": confirmed(true), "taxAttestations.firstTime": confirmed("eligible", "professional_confirmed"), "taxAttestations.second": confirmed("eligible", "professional_confirmed") });
    expect(result.amountCents).toBeNull(); expect(result.gaps.join(" ")).toMatch(/exemption/i);
  });
  it("rates use exact integer rational math and round after summing marginal slices", () => {
    const p = statePackSchema.parse(taxPack()), t = effect(p);
    const formula: Tax["formula"] = { kind: "brackets", mode: "marginal", bands: [{ fromCents: 0, toCents: 1, formula: { kind: "rate", numerator: 1, denominator: 2 } }, { fromCents: 1, toCents: null, formula: { kind: "rate", numerator: 1, denominator: 2 } }] };
    expect(calculateTax(p, { ...t, formula }, { "money.consideration": confirmed(2) }).amountCents).toBe(1);
    expect(calculateTax(p, { ...t, formula: { kind: "rate", numerator: 1, denominator: 2 } }, { "money.consideration": confirmed(Number.MAX_SAFE_INTEGER) }).amountCents).toBe(4_503_599_627_370_496);
    expect(calculateTax(p, { ...t, formula: { kind: "rate", numerator: 2, denominator: 1 } }, { "money.consideration": confirmed(Number.MAX_SAFE_INTEGER) }).amountCents).toBeNull();
    for (const [roundCents, expected] of [["half_up", 1], ["up", 1], ["down", 0]] as const) expect(calculateTax(p, { ...t, roundCents, formula: { kind: "rate", numerator: 1, denominator: 2 } }, { "money.consideration": confirmed(1) }).amountCents).toBe(expected);
  });
  it("whole-base bracket boundaries, fixed/per-unit tax, subtraction/cap and residual allocation", () => {
    const p = statePackSchema.parse(taxPack()), t = effect(p);
    const formula: Tax["formula"] = { kind: "brackets", mode: "whole_base", bands: [{ fromCents: 0, toCents: 100, formula: { kind: "fixed", cents: 3 } }, { fromCents: 100, toCents: null, formula: { kind: "rate", numerator: 1, denominator: 10 } }] };
    expect(calculateTax(p, { ...t, formula }, { "money.consideration": confirmed(100) }).amountCents).toBe(10);
    expect(calculateTax(p, { ...t, formula: { kind: "perUnit", unitCents: 500, chargeCents: 2, roundUnits: "up" } }, { "money.consideration": confirmed(501) }).amountCents).toBe(4);
    expect(calculateTax(p, { ...t, formula: { kind: "rate", numerator: 1, denominator: 1 }, basis: { fact: "money.consideration", subtractCents: 10, capCents: 50 } }, { "money.consideration": confirmed(100) }).amountCents).toBe(50);
    expect(calculateTax(p, { ...t, formula: { kind: "fixed", cents: 3 } }, inputs())).toMatchObject({ buyerCents: 1, sellerCents: 2 });
    expect(calculateTax(p, { ...t, formula: { kind: "fixed", cents: 3 }, customarySplit: { ...t.customarySplit!, remainderTo: "buyer" } }, inputs())).toMatchObject({ buyerCents: 2, sellerCents: 1 });
  });
  it("credit caps at tax, unknown eligibility is separate, and missing base never means zero", () => {
    const p = statePackSchema.parse(taxPack()), t = effect(p);
    const adjusted = { ...t, exemptions: [{ ...t.exemptions[0], adjustment: { kind: "creditCents" as const, cents: 1_000_000 } }] };
    const f = { ...inputs(), "household.firstTimeBuyer": confirmed(true) };
    expect(calculateTax(p, adjusted, f)).toMatchObject({ amountCents: 400_000, possible: [{ amountCents: 0, confirmed: false }] });
    expect(calculateTax(p, adjusted, { ...f, "taxAttestations.firstTime": confirmed("eligible", "professional_confirmed") }).amountCents).toBe(0);
    expect(calculateTax(p, t, {}).amountCents).toBeNull();
  });
  it("explicit replacement removes only named matching components; overlaps become gaps", () => {
    const p = syntheticPack(), f = inputs();
    const replacement = tax("PA.city.replacement", { scope: { state: "PA", placeGeoid: "4261000" }, formula: { kind: "fixed", cents: 1 }, combination: { groupId: "PA.transfer", mode: "replace", replacesComponentIds: ["PA.city.transfer"] } }) as Tax;
    p.rules.push({ ...p.rules[2], ruleId: "PA.replacement", effect: replacement });
    const lines = p.rules.map((_, i) => calculateTax(p, effect(p, i), f));
    expect(combineTaxes(p, lines, f).totalCents).toBe(560_001);
    const conflict = { ...replacement, componentId: "PA.city.otherReplacement" };
    p.rules.push({ ...p.rules[2], ruleId: "PA.replacement2", effect: conflict });
    expect(combineTaxes(p, [...lines, calculateTax(p, conflict, f)], f).gaps.join(" ")).toMatch(/replacement/i);
  });
  it("missing local costs/geography yield a known subtotal; cited zero coverage is explicit", () => {
    const p = syntheticPack(), f = inputs();
    const result = combineTaxes(p, p.rules.map((_, i) => calculateTax(p, effect(p, i), f)), f);
    expect(result.label).toBe("Known costs subtotal");
    expect(result.gaps).toContain("Local rule not on file: ask your title company.");
    for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }, { state: "PA", placeGeoid: "4261000" }]) for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const applicable = p.rules.filter(r => r.effect.kind === "tax" && r.effect.taxKind === taxKind && JSON.stringify(r.scope) === JSON.stringify(scope));
      p.coverage.taxes.push({ scope, taxKind, componentIds: applicable.map(r => (r.effect as Tax).componentId), zero: !applicable.length, citations: [citation], reason: "Synthetic known cost coverage" });
    }
    expect(combineTaxes(p, p.rules.map((_, i) => calculateTax(p, effect(p, i), f)), f).label).toBe("Estimate");
    expect(combineTaxes(p, [], { "home.state": confirmed("PA") }).label).toBe("Known costs subtotal");
  });
  it("PA subdivisions, place cities and school districts accumulate; missing school/municipality stay explicit", () => {
    const p = syntheticPack(), f = inputs();
    const subdivision = { state: "PA", countySubdivisionGeoid: "4200300001" };
    p.rules[1].scope = subdivision; effect(p, 1).scope = subdivision;
    const schoolScope = { state: "PA", schoolDistrictGeoid: "4200001" };
    const schoolTax: Tax = { ...effect(p, 1), scope: schoolScope, componentId: "PA.school.transfer", formula: { kind: "fixed", cents: 100 } };
    p.rules.push({ ...p.rules[1], ruleId: "PA.school.tax", scope: schoolScope, effect: schoolTax });
    const known = { ...f, "home.countySubdivisionGeoid": confirmed("4200300001", "census"), "home.schoolDistrictGeoid": confirmed("4200001", "census") };
    const lines = p.rules.map((_, i) => calculateTax(p, effect(p, i), known));
    expect(combineTaxes(p, lines, known).totalCents).toBe(760100);
    expect(combineTaxes(p, lines, { ...known, "home.schoolDistrictGeoid": undefined }).gaps).toContain("Local rule not on file: ask your title company.");
    expect(combineTaxes(p, lines, { ...known, "home.placeGeoid": undefined })).toMatchObject({ totalCents: 560100, label: "Known costs subtotal" });
  });

  it("overflowing a multi-component subtotal stays unknown instead of zero", () => {
    const p = syntheticPack(), f = inputs();
    const lines = p.rules.map((_, i) => calculateTax(p, { ...effect(p, i), formula: { kind: "fixed", cents: Number.MAX_SAFE_INTEGER } }, f));
    expect(combineTaxes(p, lines, f)).toMatchObject({ totalCents: null, buyerCents: null, sellerCents: null, label: "Known costs subtotal" });
  });

  it("possible exemptions retain ordinary tax and do not conflict with a true exemption", () => {
    const p = statePackSchema.parse(taxPack());
    p.facts.push({ key: "taxAttestations.second", type: "enum", values: ["eligible", "ineligible", "unknown"], label: "Second exemption", askRole: "title" });
    const t = effect(p);
    t.exemptions.push({ ...t.exemptions[0], exemptionId: "second", appliesWhen: { eq: ["household.primaryResidence", true] }, adjustment: { kind: "creditCents", cents: 100000 } });
    const base = { ...inputs(), "taxAttestations.firstTime": confirmed("eligible", "professional_confirmed"), "taxAttestations.second": confirmed("eligible", "professional_confirmed") };
    const unknown = calculateTax(p, t, base);
    expect(unknown).toMatchObject({ amountCents: 400000, possible: [{ amountCents: 0 }, { amountCents: 300000 }] });
    expect(unknown.gaps).toEqual([]);
    const mixed = calculateTax(p, t, { ...base, "household.firstTimeBuyer": confirmed(true) });
    expect(mixed).toMatchObject({ amountCents: 0, possible: [{ exemptionId: "second", amountCents: 300000 }] });
    expect(mixed.gaps).toEqual([]);
    const both = calculateTax(p, t, { ...base, "household.firstTimeBuyer": confirmed(true), "household.primaryResidence": confirmed(true) });
    expect(both.amountCents).toBeNull(); expect(both.gaps.join(" ")).toMatch(/conflicting exemptions/);
  });

  it("resolved no-place homes use county/subdivision coverage while unresolved place stays a gap", () => {
    const p = statePackSchema.parse(taxPack());
    const scopes = [{ state: "PA" }, { state: "PA", countyFips: "42003" }, { state: "PA", countySubdivisionGeoid: "4200300001" }];
    for (const scope of scopes) for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const hasComponent = Object.keys(scope).length === 1 && taxKind === "transfer";
      p.coverage.taxes.push({ scope, taxKind, componentIds: hasComponent ? ["PA.state.transfer"] : [], zero: !hasComponent, citations: [citation], reason: "Synthetic reviewed coverage" });
    }
    p.coverage.taxes.push({ scope: { state: "PA", placeGeoid: "4261000" }, taxKind: "transfer", componentIds: [], zero: true, citations: [citation], reason: "Separate place coverage" });
    const f = { ...inputs(), "home.placeGeoid": undefined, "home.countySubdivisionGeoid": confirmed("4200300001", "census"), "home.placeStatus": confirmed("not_in_place", "census") };
    const line = calculateTax(p, effect(p), f);
    expect(combineTaxes(p, [line], f).label).toBe("Estimate");
    const unresolved = { ...f, "home.placeStatus": confirmed("unavailable", "census") };
    expect(combineTaxes(p, [line], unresolved).gaps).toContain("Local rule not on file: ask your title company.");
    expect(combineTaxes(p, [line], { ...f, "home.placeStatus": undefined }).label).toBe("Known costs subtotal");
  });

  it("coverage does not demand tax components whose own conditions are false", () => {
    const p = statePackSchema.parse(taxPack()); p.rules[0].appliesWhen = { eq: ["home.hoa", true] };
    for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }, { state: "PA", placeGeoid: "4261000" }]) for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const hasComponent = Object.keys(scope).length === 1 && taxKind === "transfer";
      p.coverage.taxes.push({ scope, taxKind, componentIds: hasComponent ? ["PA.state.transfer"] : [], zero: !hasComponent, citations: [citation], reason: "Synthetic coverage" });
    }
    const f = { ...inputs(), "home.hoa": confirmed(false) };
    expect(combineTaxes(p, [], f)).toMatchObject({ totalCents: 0, label: "Estimate", gaps: [] });
    expect(combineTaxes(p, [], { ...f, "events.closing": undefined }).label).toBe("Estimate");
    expect(combineTaxes(p, [], { ...f, "home.hoa": undefined }).gaps).toContain("Local rule not on file: ask your title company.");
    expect(combineTaxes(p, [], { ...f, "home.hoa": confirmed(true) }).label).toBe("Known costs subtotal");
  });

  it("two true but unattested exemptions retain ordinary tax and two possible reductions", () => {
    const p = statePackSchema.parse(taxPack());
    p.facts.push({ key: "taxAttestations.second", type: "enum", values: ["eligible", "ineligible", "unknown"], label: "Second exemption", askRole: "title" });
    const t = effect(p);
    t.exemptions.push({ ...t.exemptions[0], exemptionId: "second", appliesWhen: { eq: ["household.primaryResidence", true] }, adjustment: { kind: "creditCents", cents: 100000 } });
    const f = { ...inputs(), "household.firstTimeBuyer": confirmed(true), "household.primaryResidence": confirmed(true) };
    for (const attestations of [{}, { "taxAttestations.firstTime": confirmed("unknown", "professional_confirmed"), "taxAttestations.second": confirmed("unknown", "professional_confirmed") }]) {
      const result = calculateTax(p, t, { ...f, ...attestations });
      expect(result).toMatchObject({ amountCents: 400000, possible: [{ amountCents: 0 }, { amountCents: 300000 }], gaps: [] });
    }
  });

});
