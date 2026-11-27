import { describe, expect, it, vi } from "vitest";
import { costPayerMapSchema, parseCostPayerMapJson, validateCostPayerReferences } from "../../lib/cost-payers/model";
import { nonTaxCostCategoryKeys } from "../../lib/cash-to-close/categories";
import { statePackSchema, type StatePack } from "../../lib/state-rules/model";
import { basePack, rule } from "../fixtures/state-packs/builders";

function gapMap(state = "PA") {
  return { schemaVersion: 1, state, rulesByCategory: Object.fromEntries(nonTaxCostCategoryKeys.map(key => [key, [] as string[]])) };
}
function customPack(state = "PA"): StatePack {
  const pack = basePack(state);
  pack.rules.push(rule(`${state}.synthetic.payer`, { kind: "task", label: "Synthetic residential convention", requiredDocumentCode: null }, {
    authorityKind: "custom", phase: "closing", topic: "taxes", askRole: "title", effectiveFrom: null,
    effectiveDateBasis: "Synthetic convention start unknown; not real guidance.",
  }));
  return statePackSchema.parse(pack);
}
function referencedMap(state = "PA") {
  const map = gapMap(state);
  map.rulesByCategory.title_bundle = [`${state}.synthetic.payer`];
  return map;
}

describe("docs/specs/cash-to-close.md: strict customary-payer references", () => {
  it("accepts all 25 explicit empty-array gaps without generating rules", () => {
    const pack = statePackSchema.parse(basePack());
    const before = structuredClone(pack);
    const map = parseCostPayerMapJson(JSON.stringify(gapMap()));
    expect(Object.keys(map.rulesByCategory)).toHaveLength(25);
    expect(validateCostPayerReferences(map, pack)).toEqual(gapMap());
    expect(pack).toEqual(before);
  });

  it.each<[string, (value: ReturnType<typeof gapMap>) => void]>([
    ["missing category", (v: ReturnType<typeof gapMap>) => { delete v.rulesByCategory.title_bundle; }],
    ["unknown category", (v: ReturnType<typeof gapMap>) => { v.rulesByCategory.unknown = []; }],
    ...["transfer_taxes", "recordation_taxes", "excise_taxes"].map(key => [key, (v: ReturnType<typeof gapMap>) => { v.rulesByCategory[key] = []; }] as [string, (value: ReturnType<typeof gapMap>) => void]),
    ["duplicate ID", (v: ReturnType<typeof gapMap>) => { v.rulesByCategory.title_bundle = ["PA.custom", "PA.custom"]; }],
    ["257 IDs", (v: ReturnType<typeof gapMap>) => { v.rulesByCategory.title_bundle = Array.from({ length: 257 }, (_, i) => `PA.custom.${i}`); }],
  ])("rejects %s instead of defaulting or stripping", (_name, mutate) => {
    const map = gapMap();
    mutate(map);
    expect(costPayerMapSchema.safeParse(map).success).toBe(false);
  });

  it.each(["", "PA.custom payer", "PA.custom/1", "PA.custom:1", "x".repeat(201)])("rejects invalid rule ID %j", id => {
    const map = gapMap(); map.rulesByCategory.title_bundle = [id];
    expect(costPayerMapSchema.safeParse(map).success).toBe(false);
  });
  it("accepts the existing 1–200 ID grammar and 256 unique IDs per category", () => {
    const map = gapMap();
    map.rulesByCategory.title_bundle = Array.from({ length: 255 }, (_, i) => `PA._custom-${i}`);
    map.rulesByCategory.title_bundle.push("x".repeat(200));
    map.rulesByCategory.title_search = [map.rulesByCategory.title_bundle[0]];
    expect(costPayerMapSchema.parse(map)).toEqual(map);
  });
  it.each([{}, { payer: "buyer" }, { amount: 0 }, { split: 50 }, { label: "custom" }, { status: "Confirmed" }])("rejects incomplete or policy-bearing root %j", fields => {
    const value = Object.keys(fields).length ? { ...gapMap(), ...fields } : {};
    expect(costPayerMapSchema.safeParse(value).success).toBe(false);
  });
  it.each([0, 2, "1", null])("rejects schemaVersion %j", schemaVersion => {
    expect(costPayerMapSchema.safeParse({ ...gapMap(), schemaVersion }).success).toBe(false);
  });
  it.each(["pa", "XX", "PR", " PA", ""]) ("rejects invalid USPS state %j", state => {
    expect(costPayerMapSchema.safeParse(gapMap(state)).success).toBe(false);
  });
  it.each([null, "PA.custom", {}, [null], [1]])("rejects non-reference-array value %j", value => {
    expect(costPayerMapSchema.safeParse({ ...gapMap(), rulesByCategory: { ...gapMap().rulesByCategory, title_bundle: value } }).success).toBe(false);
  });
  it("checks UTF-8 bytes before parsing, and accepts exactly 256 KiB", () => {
    const json = JSON.stringify(gapMap());
    const exact = json + " ".repeat(256 * 1024 - Buffer.byteLength(json, "utf8"));
    expect(parseCostPayerMapJson(exact)).toEqual(gapMap());
    const parse = vi.spyOn(JSON, "parse");
    try {
      expect(() => parseCostPayerMapJson("é".repeat(131073))).toThrow(/256 KiB/);
      expect(parse).not.toHaveBeenCalled();
      expect(() => parseCostPayerMapJson(exact + " ")).toThrow(/256 KiB/);
      expect(parse).not.toHaveBeenCalled();
    } finally { parse.mockRestore(); }
    expect(() => parseCostPayerMapJson("not json")).toThrow();
  });

  it.each(["PA", "MD", "DC"])("accepts synthetic %s custom closing tasks without granting eligibility", state => {
    const pack = customPack(state);
    const before = structuredClone(pack);
    const map = costPayerMapSchema.parse(referencedMap(state));
    expect(validateCostPayerReferences(map, pack)).toEqual(map);
    expect(pack).toEqual(before);
    expect(pack.rules[0]).toMatchObject({ status: "AI-drafted", reviewer: null, lastVerifiedAt: null, effectiveFrom: null });
    expect(pack.readiness.every(entry => entry.status === "pending")).toBe(true);
  });
  it("rejects map/pack state mismatch, including empty maps", () => {
    expect(() => validateCostPayerReferences(costPayerMapSchema.parse(gapMap("MD")), customPack())).toThrow();
  });
  it("rejects absent IDs instead of resolving them from a different pack", () => {
    const map = referencedMap(); map.rulesByCategory.title_bundle = ["PA.absent"];
    expect(() => validateCostPayerReferences(costPayerMapSchema.parse(map), customPack())).toThrow();
  });
  it.each([
    ["wrong-state scope", { scope: { state: "MD" } }],
    ["explanation authority", { authorityKind: "explanation" }],
    ["law authority", { authorityKind: "law" }],
    ["under-contract phase", { phase: "under_contract" }],
    ["non-task effect", { effect: { kind: "fact", key: "terms.synthetic", value: true } }],
  ])("rejects %s on a referenced stable ID", (_name, changes) => {
    const pack = customPack();
    Object.assign(pack.rules[0], changes);
    expect(() => validateCostPayerReferences(costPayerMapSchema.parse(referencedMap()), pack)).toThrow();
  });
  it("checks every version, without selecting a date or dropping older invalid references", () => {
    const pack = customPack();
    pack.rules.push({ ...structuredClone(pack.rules[0]), version: 2, authorityKind: "explanation" });
    expect(() => validateCostPayerReferences(costPayerMapSchema.parse(referencedMap()), pack)).toThrow();
    pack.rules[1].authorityKind = "custom";
    pack.rules[0].status = "retired";
    expect(validateCostPayerReferences(costPayerMapSchema.parse(referencedMap()), pack)).toEqual(referencedMap());
  });
});
