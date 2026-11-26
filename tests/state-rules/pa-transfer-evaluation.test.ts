import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema, type Facts } from "../../lib/state-rules/model";
const pack = () => statePackSchema.parse(JSON.parse(readFileSync(new URL("../../data/state-packs/PA/2.json", import.meta.url), "utf8")));
const at = "2026-11-26T12:00:00Z";
function facts(extra: Record<string, unknown> = {}): Facts {
  return Object.fromEntries(Object.entries({ "home.state": "PA", "home.countyFips": "42101", "home.countySubdivisionGeoid": "4210160000",
    "home.placeGeoid": "4260000", "home.schoolDistrictGeoid": "4218990", "home.tractGeoid": "42101000100", "terms.stage": "closing",
    "money.stateTransferTaxable": 40_000_000, "money.localTransferTaxable": 40_000_000,
    "events.closingPlanned": { on: "2026-12-15", at: null, zone: null }, ...extra }).map(([key, value]) => [key, { value, provenance: key.startsWith("home.") ? "census" : key.startsWith("taxAttestations.") ? "professional_confirmed" : "household_confirmed", asOf: at }]));
}
// Passing checks are supplied in memory for calculation tests only. These do
// not record checks, confirmation or readiness for the real candidate.
function engine() { const p = pack(); return createRuleEngine(p, p.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }))); }
describe("docs/specs/state-pa.md — real release 2 through the generic engine", () => {
  it("keeps Philadelphia unpriced without independent power evidence and preserves missing school/zero evidence", () => {
    const result = engine().evaluateRules(facts(), "2026-11-26");
    expect(result.taxes).toMatchObject({ totalCents: 400_000, label: "Known costs subtotal" });
    expect(result.taxes!.lines.map(line => line.componentId).sort()).toEqual(["PA.state.transfer"]);
    expect(result.taxes!.gaps.length).toBeGreaterThan(0); expect(result.readiness?.ready).toBe(false);
    expect(result.proposals.some(row => row.rule.ruleId === "PA.school.unified.4218990.transfer-review")).toBe(true);
    expect(result.taxes!.lines.every(line => line.statutoryLiability === null)).toBe(true);
  });
  it("does not infer a local zero when the professionally eligible state family transfer is waived", () => {
    const result = engine().evaluateRules(facts({ "taxAttestations.paStateFamilyTransfer": "eligible", "money.localTransferTaxable": 20_000_000 }), "2026-11-26");
    expect(result.taxes).toMatchObject({ totalCents: 0, label: "Known costs subtotal" });
    expect(result.taxes!.lines.find(line => line.componentId === "PA.state.transfer")).toMatchObject({ amountCents: 0, appliedExemption: "paStateFamilyTransfer" });
    expect(result.taxes!.lines).toHaveLength(1); expect(result.taxes!.gaps.length).toBeGreaterThan(0);
    expect(result.proposals.some(row => row.rule.ruleId === "PA.municipality.4210160000.transfer-review")).toBe(true);
  });
  it("uses only the planned closing for the priced state line and never prices uncaptured local components", () => {
    const missingBase = facts(); delete missingBase["money.localTransferTaxable"];
    const result = engine().evaluateRules(missingBase, "2026-11-26");
    expect(result.taxes!.lines.some(line => line.componentId === "PA.municipality.4210160000.transfer")).toBe(false);
    expect(result.taxes).toMatchObject({ totalCents: 400_000, label: "Known costs subtotal" });
    const missingPlanned = facts({ "events.closing": { on: "2026-12-15", at: null, zone: null } }); delete missingPlanned["events.closingPlanned"];
    const undated = engine().evaluateRules(missingPlanned, "2026-11-26");
    for (const ruleId of ["PA.tax.transfer"]) expect(undated.unknown).toContainEqual(expect.objectContaining({ ruleId, missing: expect.arrayContaining(["events.closingPlanned"]) }));
    expect(undated.proposals.filter(row => row.rule.effect.kind === "tax")).toEqual([]);
    const beforeCity = engine().evaluateRules(facts({ "events.closingPlanned": { on: "2025-06-30", at: null, zone: null } }), "2026-11-26");
    expect(beforeCity.taxes!.lines.map(line => line.componentId)).toEqual(["PA.state.transfer"]);
  });
  it.each(["4219170", "4202970"])("keeps Pittsburgh school %s distinct, scoped and unpriced until the conflict and dates are resolved", district => {
    const result = engine().evaluateRules(facts({ "home.countyFips": "42003", "home.countySubdivisionGeoid": "4200361000", "home.placeGeoid": "4261000", "home.schoolDistrictGeoid": district, "home.tractGeoid": "42003020100" }), "2026-11-26");
    expect(result.taxes!.lines.map(line => line.componentId)).toEqual(["PA.state.transfer"]);
    const schools = result.proposals.filter(row => row.rule.ruleId.startsWith("PA.school.")).map(row => row.rule.ruleId);
    expect(schools).toEqual([`PA.school.unified.${district}.transfer-review`]);
    expect(result.proposals.find(row => row.rule.ruleId === `PA.school.unified.${district}.transfer-review`)).toMatchObject({ explanatoryOnly: true });
    expect(result.taxes!.gaps.length).toBeGreaterThan(0); expect(result.readiness?.ready).toBe(false);
  });
});

describe("docs/specs/state-pa.md — independent enabling authority is required", () => {
  it("Philadelphia remains a cited unpriced gap when only its levy and not its enabling authority is captured", () => {
    const result = engine().evaluateRules(facts(), "2026-11-26");
    expect(result.taxes!.lines.map(line => line.componentId)).toEqual(["PA.state.transfer"]);
    expect(result.proposals.find(row => row.rule.ruleId === "PA.municipality.4210160000.transfer-review"))
      .toMatchObject({ explanatoryOnly: true, rule: { effect: { kind: "task" }, effectiveFrom: null } });
    expect(result.taxes).toMatchObject({ totalCents: 400_000, label: "Known costs subtotal" });
  });
});
