import { describe, expect, it } from "vitest";
import { addressKey, currentJurisdictions, emptyFacts, newLookup } from "../../lib/jurisdictions/model";
import { evaluateScope } from "../../lib/state-rules/conditions";
import { ruleContentHash, statePackSchema, validateFacts, type Facts, type Scope } from "../../lib/state-rules/model";
import { taxCoverageGaps } from "../../lib/state-rules/taxes";
import { createCoverageReport, type CoverageSnapshot, type InventoryHome } from "../../scripts/state-rules/coverage-report";
import { basePack, citation, taxPack } from "../fixtures/state-packs/builders";

const now = new Date("2026-11-26T12:00:00Z");
const gap = "Local rule not on file: ask your title company.";

function home(id = "private-review-home"): InventoryHome {
  const row: InventoryHome = { ...emptyFacts, id, searchId: "private-review-search",
    addressLine: "991 Private Review Street", city: "Private postal city", state: "PA", zip: "15000",
    jurisdictionState: "PA", stateFips: "42", countyFips: "42003", countyName: "Public county",
    countySubdivisionGeoid: "4200361000", countySubdivisionName: "Public municipality",
    countySubdivisionLsadc: "25", countySubdivisionFuncstat: "F", placeGeoid: "4261000", placeName: "Public place", placeKind: "incorporated",
    unifiedSchoolDistrictGeoid: "4219170", unifiedSchoolDistrictName: "Public unified school",
    censusTractGeoid: "42003020100", censusTractName: "Public tract", jurisdictionAddressKey: "",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "resolved", placeStatus: "present", resolvedAt: now.toISOString() } };
  row.jurisdictionAddressKey = addressKey(row);
  return row;
}

function zero(scope: Scope) {
  return { scope, taxKind: "transfer" as const, componentIds: [], zero: true, citations: [citation], reason: "Synthetic cited zero; never legal guidance." };
}

function fixture(): CoverageSnapshot {
  const row = home(), raw = basePack("PA");
  raw.rules = [];
  const scopes: Scope[] = [{ state: "PA" }, { state: "PA", countyFips: "42003" }, { state: "PA", placeGeoid: "4261000" },
    { state: "PA", countySubdivisionGeoid: "4200361000" }, { state: "PA", schoolDistrictGeoid: "4219170" }, { state: "PA", tractGeoid: "42003020100" }];
  const pack = statePackSchema.parse({ ...raw, coverage: { topics: [], taxes: scopes.flatMap(scope =>
    (["transfer", "recordation", "excise"] as const).map(taxKind => ({ ...zero(scope), taxKind }))) } });
  return { homes: [row], deals: [], packs: [pack], checks: [],
    sourceEvidence: [{ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash, current: true }] };
}

function geography(row: InventoryHome): Facts {
  const values: Record<string, string | null> = { state: row.jurisdictionState, countyFips: row.countyFips,
    countySubdivisionGeoid: row.countySubdivisionGeoid, placeGeoid: row.placeGeoid, placeStatus: row.jurisdictionLookup!.placeStatus,
    tractGeoid: row.censusTractGeoid, schoolDistrictGeoid: row.unifiedSchoolDistrictGeoid,
    elementarySchoolDistrictGeoid: row.elementarySchoolDistrictGeoid, secondarySchoolDistrictGeoid: row.secondarySchoolDistrictGeoid };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)
    .map(([key, value]) => [`home.${key}`, { value, provenance: "census", asOf: now.toISOString() }]));
}
const report = (snapshot: CoverageSnapshot) => createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });

describe("docs/specs/state-pa.md — report evidence and calculator scope parity", () => {
  it("a stale exemption-only source leaves a gap even when the tax rule's direct citations are fresh", async () => {
    const snapshot = fixture(), p = snapshot.packs[0], rawTax = taxPack("PA");
    const exemptionCitation = { ...citation, sourceId: "synthetic-exemption" };
    const source = { ...structuredClone(p.sources[0]), sourceId: exemptionCitation.sourceId };
    const taxRule = statePackSchema.parse({ ...rawTax, sources: [...rawTax.sources, source], rules: [{ ...rawTax.rules[0],
      effect: { ...rawTax.rules[0].effect as Record<string, unknown>, exemptions: [{ exemptionId: "firstTime", citations: [exemptionCitation],
        appliesWhen: { eq: ["taxAttestations.firstTime", "eligible"] }, adjustment: { kind: "waive" }, liabilityOverride: null }] } }] }).rules[0];
    p.facts = statePackSchema.parse(rawTax).facts;
    p.sources.push(source);
    p.rules.push(taxRule);
    const stateTransfer = p.coverage.taxes.find(row => Object.keys(row.scope).length === 1 && row.taxKind === "transfer")!;
    stateTransfer.zero = false; stateTransfer.componentIds = ["PA.state.transfer"];
    snapshot.packs = [statePackSchema.parse(p)];
    snapshot.checks = [{ ruleId: taxRule.ruleId, version: taxRule.version, contentHash: ruleContentHash(taxRule), result: "pass" }];
    snapshot.sourceEvidence.push({ sourceId: exemptionCitation.sourceId, snapshotHash: exemptionCitation.snapshotHash, current: true });
    expect((await report(snapshot)).complete).toBe(true);

    snapshot.sourceEvidence[1].current = false;
    const stale = await report(snapshot);
    expect(stale.complete).toBe(false);
    expect(stale.tuples[0].gaps).toContainEqual(expect.objectContaining({ kind: "tax", text: gap }));
  });

  it("an UNKNOWN extra tax-coverage qualifier leaves the same gap as the calculator", async () => {
    const snapshot = fixture();
    expect((await report(snapshot)).complete).toBe(true);
    const unknownScope: Scope = { state: "PA", countyFips: "42003", elementarySchoolDistrictGeoid: "4200001" };
    snapshot.packs[0].coverage.taxes.push(zero(unknownScope));
    snapshot.packs = [statePackSchema.parse(snapshot.packs[0])];
    const facts = validateFacts(snapshot.packs[0], geography(snapshot.homes[0]));
    expect(evaluateScope(unknownScope, facts).value).toBe("unknown");
    expect(taxCoverageGaps(snapshot.packs[0], facts, [])).toEqual([gap]);

    const unknown = await report(snapshot);
    expect(unknown.complete).toBe(false);
    expect(unknown.tuples[0].gaps).toContainEqual(expect.objectContaining({ kind: "tax", text: gap }));
  });
  it("same-unified homes with different current elementary/secondary keys cannot share false-complete coverage", async () => {
    const snapshot = fixture(), first = snapshot.homes[0];
    first.elementarySchoolDistrictGeoid = "4200001"; first.elementarySchoolDistrictName = "Public elementary A";
    first.secondarySchoolDistrictGeoid = "4200002"; first.secondarySchoolDistrictName = "Public secondary A";
    const second = { ...first, id: "private-review-second", elementarySchoolDistrictGeoid: "4200003",
      elementarySchoolDistrictName: "Public elementary B", secondarySchoolDistrictGeoid: "4200004", secondarySchoolDistrictName: "Public secondary B" };
    for (const scope of [{ state: "PA" as const, elementarySchoolDistrictGeoid: "4200001" },
      { state: "PA" as const, secondarySchoolDistrictGeoid: "4200002" }])
      for (const taxKind of ["transfer", "recordation", "excise"] as const) snapshot.packs[0].coverage.taxes.push({ ...zero(scope), taxKind });
    snapshot.packs = [statePackSchema.parse(snapshot.packs[0])];
    // Existing national fact validation and the real address-key projection both
    // retain all three present district kinds; no invented malformed pack bypass.
    for (const row of [first, second]) {
      expect(validateFacts(snapshot.packs[0], geography(row))["home.schoolDistrictGeoid"]?.value).toBe("4219170");
      expect(currentJurisdictions(row).elementarySchoolDistrictGeoid).toBe(row.elementarySchoolDistrictGeoid);
    }
    expect(taxCoverageGaps(snapshot.packs[0], geography(first), [])).toEqual([]);
    expect(taxCoverageGaps(snapshot.packs[0], geography(second), [])).toEqual([gap]);
    expect((await report(snapshot)).complete).toBe(true);
    expect((await report({ ...snapshot, homes: [second] })).complete).toBe(false);

    // Adding an uncovered saved home must not collapse its current districts into
    // the first home's unified key and erase the calculator's missing scopes.
    const combined = await report({ ...snapshot, homes: [first, second] });
    expect(combined.complete).toBe(false);
  });
});
