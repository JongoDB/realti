import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addressKey, emptyFacts, newLookup } from "../../lib/jurisdictions/model";

const now = new Date("2026-11-26T12:00:00Z");
function home(id: string, county: string, subdivision: string, place: string, district: string, tract: string) {
  const row = { ...emptyFacts, id, searchId: `private-search-${id}`, status: "archived",
    addressLine: `991 Private Address Lane ${id}`, city: "Private postal city", state: "PA", zip: "99999",
    jurisdictionState: "PA", stateFips: "42", countyFips: county, countyName: "Public county name",
    countySubdivisionGeoid: subdivision, countySubdivisionName: "Public municipality name",
    countySubdivisionLsadc: "43", countySubdivisionFuncstat: "F", placeGeoid: place, placeName: "Public place name", placeKind: "incorporated",
    unifiedSchoolDistrictGeoid: district, unifiedSchoolDistrictName: "Public school district", censusTractGeoid: tract, censusTractName: "Public census tract",
    jurisdictionAddressKey: "", jurisdictionLookup: { ...newLookup(now.getTime()), status: "resolved" as const, placeStatus: "present" as const,
      resolvedAt: now.toISOString(), returnedVintage: { name: "Census2020_Current", id: "4" } } };
  row.jurisdictionAddressKey = addressKey(row); return row;
}

describe("docs/specs/state-pa.md — owner-run in-use coverage snapshot", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
  afterEach(() => vi.useRealTimers());

  it("Every in-use municipality and district has cited tax coverage or an explicit gap", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const pittsburgh = home("private-home-a", "42003", "4200361000", "4261000", "4219170", "42003020100");
    const philadelphia = home("private-home-b", "42101", "4210160000", "4260000", "4218990", "42101000100");
    const upperMerion = home("private-home-c", "42091", "4209179136", "4239736", "4224480", "42091200000");
    // Corrupt labels must not turn an address into a purported public name.
    pittsburgh.countyName = pittsburgh.addressLine;
    philadelphia.unifiedSchoolDistrictName = "123 Private Household Street";
    const repository = { readSnapshot: vi.fn(async () => ({ homes: [pittsburgh, philadelphia, upperMerion], deals: [
      { id: "private-active-a", searchId: pittsburgh.searchId, homeId: pittsburgh.id, status: "under_contract" },
      { id: "private-active-missing", searchId: "private-household", homeId: null, status: "under_contract", homeSnapshot: { addressLine: "999 Private Deal Snapshot Street" } },
      { id: "private-closed", searchId: "private-household", homeId: "private-unsaved-closed-home", status: "closed" },
      { id: "private-terminated", searchId: "private-household", homeId: "private-unsaved-terminated-home", status: "terminated" },
    ], packs: [], checks: [], sourceEvidence: [] })) };
    const report = await createCoverageReport(repository, { clock: () => now });
    expect(repository.readSnapshot).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ measured: true, complete: false, counts: { savedHomes: 3, underContractDeals: 2, candidates: 4, resolved: 3, unresolved: 1 } });
    expect(report.tuples).toHaveLength(3);
    expect(report.tuples.map(tuple => tuple.countySubdivisionGeoid).sort()).toEqual(["4200361000", "4209179136", "4210160000"]);
    expect(report.tuples.map(tuple => tuple.schoolDistrictGeoid).sort()).toEqual(["4218990", "4219170", "4224480"]);
    for (const tuple of report.tuples) {
      expect(tuple.gaps).toContainEqual(expect.objectContaining({ kind: "tax", askRole: "title", text: "Local rule not on file: ask your title company." }));
      expect(tuple.placeStatus).toBe("present"); expect(tuple.tractGeoid).toMatch(/^42\d{9}$/);
      expect(tuple.countySubdivisionFuncstat).toBe("F");
    }
    expect(report.unresolved).toContainEqual({ reason: "active_deal_home_unavailable", count: 1 });
    const serialized = JSON.stringify(report);
    for (const privateValue of ["991 Private Address", "123 Private Household Street", "999 Private Deal Snapshot Street", "private-home", "private-search", "private-active", "private-household", "private-unsaved", "Private postal city"])
      expect(serialized).not.toContain(privateValue);
  });
});

// Public, synthetic research fixtures: never household financial inputs.
import { basePack, citation, rule, taxPack } from "../fixtures/state-packs/builders";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import type { CoverageSnapshot } from "../../scripts/state-rules/coverage-report";
function completeSnapshot(): CoverageSnapshot {
  const h = home("private-coverage-home", "42003", "4200361000", "4261000", "4219170", "42003020100");
  const raw = basePack("PA");
  const scopes = [{ state: "PA" }, { state: "PA", countyFips: h.countyFips! }, { state: "PA", placeGeoid: h.placeGeoid! },
    { state: "PA", countySubdivisionGeoid: h.countySubdivisionGeoid! }, { state: "PA", schoolDistrictGeoid: h.unifiedSchoolDistrictGeoid! }, { state: "PA", tractGeoid: h.censusTractGeoid! }];
  const pack = statePackSchema.parse({ ...raw, coverage: { topics: [], taxes: scopes.flatMap(scope => ["transfer", "recordation", "excise"].map(taxKind => ({ scope, taxKind, zero: true, componentIds: [], citations: [citation], reason: "Synthetic cited zero, not Pennsylvania guidance." }))), localTopics: [{ topic: "taxes", scopeField: "countySubdivisionGeoid" }] } });
  const local = statePackSchema.parse({ ...pack, rules: [rule("PA.synthetic.local", { kind: "task", label: "Synthetic local research", requiredDocumentCode: null }, { scope: scopes[3], topic: "taxes", effectiveFrom: "2020-01-01" })] }).rules[0];
  pack.rules.push(local);
  pack.coverage.topics.push({ topic: "taxes", scope: scopes[3], status: "covered", ruleIds: [local.ruleId], citations: [citation], reason: "Synthetic scoped research.", askRole: "title" });
  return { homes: [h], deals: [], packs: [pack], checks: [{ ruleId: local.ruleId, version: 1, contentHash: ruleContentHash(local), result: "pass" }], sourceEvidence: [{ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash, current: true }] };
}
describe("docs/specs/state-pa.md — coverage evidence, not a cost calculation", () => {
  it("requires current cited zeros at every calculator scope and checked local topics", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot();
    const report = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(report.complete).toBe(true); expect(report.tuples[0].gaps).toEqual([]);
    expect(report.tuples[0].taxes).toHaveLength(18);
    expect(report.tuples[0].taxes.every(row => row.status === "cited_zero")).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(/amountCents|priceCents|closingPlanned|private-coverage/);
    snapshot.sourceEvidence[0].current = false;
    const stale = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(stale.complete).toBe(false);
    expect(stale.tuples[0].taxes.every(row => row.status === "evidence_unavailable")).toBe(true);
  });
  it("an empty measured inventory never passes, and stale geography never uses postal state", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(); snapshot.homes[0].addressLine = "402 Changed private address";
    const report = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(report).toMatchObject({ complete: false, counts: { resolved: 0, unresolved: 1 }, tuples: [] });
    snapshot.homes = [];
    expect(await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now })).toMatchObject({ measured: true, complete: false, tuples: [] });
  });
  it("accumulates release history and reports a dated-but-unchecked local component as unavailable", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot();
    const p = snapshot.packs[0];
    const newer = structuredClone(p); newer.release = 2; newer.rules = []; snapshot.packs.push(newer);
    const report = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(report.complete).toBe(true); // Dropping a row in a later release never deletes it.
    snapshot.checks = [];
    const unchecked = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(unchecked.complete).toBe(false); expect(unchecked.tuples[0].gaps).toContainEqual(expect.objectContaining({ kind: "topic", topic: "taxes" }));
  });
  it("deduplicates current tuples, handles split schools and proven non-membership without inventing a place", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(); const first = snapshot.homes[0];
    first.unifiedSchoolDistrictGeoid = null; first.elementarySchoolDistrictGeoid = "4200001"; first.secondarySchoolDistrictGeoid = "4200002";
    first.placeGeoid = null; first.jurisdictionLookup!.placeStatus = "not_in_place";
    snapshot.homes.push({ ...first, id: "private-duplicate" });
    const report = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(report.tuples).toHaveLength(2); expect(report.tuples.map(row => row.districtKind).sort()).toEqual(["elementary", "secondary"]);
    for (const tuple of report.tuples) { expect(tuple.candidateCount).toBe(2); expect(tuple.taxes.some(row => "placeGeoid" in row.scope)).toBe(false); }
  });
});


describe("docs/specs/state-pa.md — report version and check provenance", () => {
  it("uses the report as-of selection without inventing a closing date, and never falls back from an unchecked current version", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(), template = taxPack("PA");
    const older = statePackSchema.parse(template).rules[0];
    const newer = structuredClone(older); newer.version = 2; newer.effectiveFrom = "2027-01-01";
    const pack = statePackSchema.parse({ ...snapshot.packs[0], facts: template.facts, rules: [...snapshot.packs[0].rules, older, newer] });
    pack.coverage.taxes.find(row => row.scope.state === "PA" && Object.keys(row.scope).length === 1 && row.taxKind === "transfer")!.componentIds = ["PA.state.transfer"];
    pack.coverage.taxes.find(row => Object.keys(row.scope).length === 1 && row.taxKind === "transfer")!.zero = false;
    snapshot.packs = [pack]; snapshot.checks.push({ ruleId: older.ruleId, version: 1, contentHash: ruleContentHash(older), result: "pass" });
    const read = () => createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect((await read()).complete).toBe(true);
    newer.effectiveFrom = "2026-01-01"; pack.rules[pack.rules.length - 1] = newer;
    expect((await read()).tuples[0].taxes).toContainEqual({ scope: { state: "PA" }, taxKind: "transfer", status: "rule_unavailable" });
    snapshot.checks.push({ ruleId: newer.ruleId, version: 2, contentHash: ruleContentHash(newer), result: "pass" });
    expect((await read()).complete).toBe(true);
    newer.effectiveFrom = null;
    // The established earlier version still selects, exactly as the shared engine does.
    expect((await read()).complete).toBe(true);
  });
});

describe("docs/specs/state-pa.md — exact-locality evidence freshness", () => {
  it("a current statewide row cannot mask stale citations on the exact-locality topic row", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(), p = snapshot.packs[0];
    const staleCitation = { ...citation, sourceId: "synthetic-stale" };
    p.sources.push({ ...structuredClone(p.sources[0]), sourceId: staleCitation.sourceId });
    const local = p.coverage.topics[0]; local.citations = [staleCitation];
    p.coverage.topics.push({ ...structuredClone(local), scope: { state: "PA" }, citations: [citation] });
    snapshot.packs = [statePackSchema.parse(p)];
    snapshot.sourceEvidence.push({ sourceId: staleCitation.sourceId, snapshotHash: staleCitation.snapshotHash, current: false });
    const read = () => createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    const stale = await read(); expect(stale.complete).toBe(false);
    expect(stale.tuples[0].gaps).toContainEqual(expect.objectContaining({ kind: "topic", topic: "taxes" }));
    snapshot.sourceEvidence[1].current = true;
    expect((await read()).complete).toBe(true);
  });
});

describe("docs/specs/state-pa.md — Census projection privacy allowlist", () => {
  it("preserves the UUID probe: a malformed unified ID cannot pass through valid split schools", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(), row = snapshot.homes[0];
    const privateId = "57d67be8-2a25-4e88-b2d4-5b5081a25e20";
    row.id = privateId; row.unifiedSchoolDistrictGeoid = privateId;
    row.elementarySchoolDistrictGeoid = "4200001"; row.secondarySchoolDistrictGeoid = "4200002";
    const result = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(result).toMatchObject({ counts: { resolved: 0, unresolved: 1 }, tuples: [], complete: false });
    expect(JSON.stringify(result)).not.toContain(privateId);
  });
  it("rejects malformed populated identifiers independently of another valid school path", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const ids = ["jurisdictionState", "stateFips", "countyFips", "countySubdivisionGeoid", "placeGeoid", "censusTractGeoid", "unifiedSchoolDistrictGeoid", "elementarySchoolDistrictGeoid", "secondarySchoolDistrictGeoid"];
    const malformed = ["", "user_private_identifier", "abc@example.invalid", "555-0100", "123 Private Street", ...Array.from({ length: 8 }, (_, i) => `abcdef01-2345-${i + 1}678-9abc-0123456789ab`)];
    for (const field of ids) for (const value of malformed) {
      const snapshot = completeSnapshot(), row = snapshot.homes[0];
      row.elementarySchoolDistrictGeoid = "4200001"; row.secondarySchoolDistrictGeoid = "4200002";
      (row as unknown as Record<string, unknown>)[field] = value;
      const result = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
      expect(result.counts.unresolved, field).toBe(1); expect(result.tuples, field).toEqual([]);
      if (value) expect(JSON.stringify(result), field).not.toContain(value);
    }
    const mismatch = completeSnapshot(); mismatch.homes[0].stateFips = "24";
    expect((await createCoverageReport({ readSnapshot: async () => mismatch }, { clock: () => now })).counts.unresolved).toBe(1);
  });
  it("fuzzes every projected label and metadata field without allowing opaque IDs or contact/address strings", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const hostile = ["user_private_identifier", "usr-private-id", "resource-private-id", "cm1234567890abcdefghijklmnop", "private@example.invalid", "(555) 555-0100", "Jane Doe 555-0100", "123 Private Street", ...Array.from({ length: 8 }, (_, i) => `abcdef01-2345-${i + 1}678-9abc-0123456789ab`)];
    const fields = ["countyName", "countySubdivisionName", "placeName", "unifiedSchoolDistrictName", "elementarySchoolDistrictName", "secondarySchoolDistrictName", "censusTractName", "countySubdivisionLsadc", "countySubdivisionFuncstat", "placeKind"];
    for (const field of fields) for (const value of hostile) {
      const snapshot = completeSnapshot(); snapshot.homes[0].elementarySchoolDistrictGeoid = "4200001"; snapshot.homes[0].secondarySchoolDistrictGeoid = "4200002";
      (snapshot.homes[0] as unknown as Record<string, unknown>)[field] = value;
      const result = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
      expect(JSON.stringify(result), field).not.toContain(value);
    }
    for (const field of ["name", "id"] as const) for (const value of hostile) {
      const snapshot = completeSnapshot(); snapshot.homes[0].jurisdictionLookup!.returnedVintage![field] = value;
      const result = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
      expect(JSON.stringify(result), `vintage.${field}`).not.toContain(value);
    }
  });
  it("normalizes parseable resolvedAt values and suppresses labels without a validated identifier", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(), row = snapshot.homes[0];
    row.jurisdictionLookup!.resolvedAt = "Thu, 26 Nov 2026 10:00:00 GMT (Jane Doe 555-0100)";
    row.placeGeoid = null; row.placeName = "Unrelated Private Place"; row.jurisdictionLookup!.placeStatus = "not_in_place";
    row.elementarySchoolDistrictGeoid = null; row.elementarySchoolDistrictName = "Unrelated Private School";
    const result = await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now });
    expect(result.tuples[0]).toMatchObject({ resolvedAt: "2026-11-26T10:00:00.000Z", placeName: null });
    expect(JSON.stringify(result)).not.toMatch(/Jane Doe|555-0100|Unrelated Private/);
  });
  it("retains strictly formatted public Census labels when their identifiers are valid", async () => {
    const { createCoverageReport } = await import("../../scripts/state-rules/coverage-report");
    const snapshot = completeSnapshot(), row = snapshot.homes[0];
    row.countyName = "Allegheny County"; row.countySubdivisionName = "Pittsburgh city"; row.placeName = "Pittsburgh city";
    row.unifiedSchoolDistrictName = "Pittsburgh School District"; row.censusTractName = "Census Tract 201.00";
    expect((await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now })).tuples[0])
      .toMatchObject({ countyName: "Allegheny County", countySubdivisionName: "Pittsburgh city", placeName: "Pittsburgh city", schoolDistrictName: "Pittsburgh School District", tractName: "Census Tract 201.00", vintage: { name: "Census2020_Current", id: "4" } });
    row.jurisdictionLookup!.returnedVintage!.name = "Census2020_Census2020";
    expect((await createCoverageReport({ readSnapshot: async () => snapshot }, { clock: () => now })).tuples[0].vintage?.name).toBe("Census2020_Census2020");
  });
});
