import { describe, expect, it } from "vitest";
import { createRuleEngine, deduplicateGaps, type StructuredGap } from "@/lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema, type Facts, type StatePack } from "@/lib/state-rules/model";
import { basePack, citation, confirmed, rule, taxPack } from "../fixtures/state-packs/builders";

const text = "Local rule not on file: ask your title company.";
const scope = { state: "MD", countySubdivisionGeoid: "2403199999" };
const facts: Facts = {
  "home.state": confirmed("MD"), "home.countyFips": confirmed("24031", "census"),
  "home.countySubdivisionGeoid": confirmed(scope.countySubdivisionGeoid, "census"),
  "home.placeStatus": confirmed("not_in_place", "census"),
};
function pack() {
  const raw = basePack("MD");
  return statePackSchema.parse({ ...raw, coverage: { ...raw.coverage, localTopics: [
    { topic: "disclosure", scopeField: "countySubdivisionGeoid", label: "Resale inspection/certificate" },
    { topic: "funding", scopeField: "schoolDistrictGeoid" },
  ] } });
}
function zeroTaxes(p: StatePack) {
  for (const target of [{ state: "MD" }, { state: "MD", countyFips: "24031" }, scope]) {
    for (const taxKind of ["transfer", "recordation", "excise"] as const) p.coverage.taxes.push({ scope: target, taxKind, zero: true, componentIds: [], citations: [citation], reason: "Synthetic zero only.", });
  }
}
function coverLocal(p: StatePack) {
  p.coverage.localTopics = p.coverage.localTopics?.filter(entry => entry.topic !== "funding");
  const candidate = rule("MD.synthetic.local", { kind: "task", label: "Synthetic local guidance", requiredDocumentCode: null }, { scope, topic: "disclosure", askRole: "title" });
  p.rules.push(statePackSchema.parse({ ...basePack("MD"), rules: [candidate] }).rules[0]);
  p.coverage.topics.push({ topic: "disclosure", scope, status: "covered", ruleIds: [candidate.ruleId], citations: [citation], reason: "Synthetic local research.", askRole: "title" });
}
function evaluate(p: StatePack, input = facts) {
  return createRuleEngine(p, p.rules.map(r => ({ ruleId: r.ruleId, version: r.version, contentHash: ruleContentHash(r), result: "pass" as const }))).evaluateRules(input, "2026-11-26");
}
const shared = (result: ReturnType<typeof evaluate>) => result.gaps.filter(gap => gap.text === text);

describe("docs/specs/state-rules.md: bounded local coverage display causes", () => {
  it("unions missing tax and local causes before shared-text deduplication, outside PA", () => {
    const result = evaluate(pack());
    const causes = ["Excise tax", "Local funding", "Recordation tax", "Resale inspection/certificate", "Transfer tax"];
    expect(shared(result)).toHaveLength(2);
    for (const gap of shared(result)) expect(gap.coverageCauses).toEqual(causes);
    for (const gap of result.readiness!.gaps.filter(gap => gap.text === text)) expect(gap.coverageCauses).toEqual(causes);
    expect(result.readiness!.ready).toBe(false);
  });
  it("covered tax kinds disappear while missing municipal guidance stays", () => {
    const p = pack(); zeroTaxes(p);
    for (const gap of shared(evaluate(p))) expect(gap.coverageCauses).toEqual(["Local funding", "Resale inspection/certificate"]);
  });
  it("missing tax kinds retain causes when all local topics are researched", () => {
    const p = pack(); coverLocal(p);
    expect(shared(evaluate(p))).toEqual([{ text, ruleId: null, topic: null, askRole: "title", coverageCauses: ["Excise tax", "Recordation tax", "Transfer tax"] }]);
  });
  it("an entirely covered inventory has no shared local gap", () => {
    const p = pack(); coverLocal(p); zeroTaxes(p);
    expect(shared(evaluate(p))).toEqual([]);
  });
  it("replacement components do not invent an additional missing tax cause", () => {
    const p = pack(); coverLocal(p); zeroTaxes(p);
    const priced = statePackSchema.parse(taxPack("MD"));
    p.facts = priced.facts;
    const original = priced.rules[0];
    const replacement = structuredClone(original);
    replacement.ruleId = "MD.replacement.tax";
    if (replacement.effect.kind !== "tax") throw new Error("Fixture must be a tax");
    replacement.effect.componentId = "MD.new.transfer";
    replacement.effect.combination = { groupId: "MD.transfer", mode: "replace", replacesComponentIds: ["MD.state.transfer"] };
    p.rules.push(original, replacement);
    const stateTransfer = p.coverage.taxes.find(row => Object.keys(row.scope).length === 1 && row.taxKind === "transfer")!;
    stateTransfer.zero = false; stateTransfer.componentIds = ["MD.state.transfer", "MD.new.transfer"];
    p.coverage.taxes = p.coverage.taxes.filter(row => !(row.scope.countyFips && row.taxKind === "recordation"));
    const result = evaluate(p, { ...facts, "money.consideration": confirmed(10000000), "events.closing": confirmed({ on: "2026-11-26", at: null, zone: null }) });
    expect(result.taxes!.lines.map(line => line.componentId)).toEqual(["MD.new.transfer"]);
    expect(shared(result)[0].coverageCauses).toEqual(["Recordation tax"]);
    expect(result.readiness!.gaps.find(gap => gap.text === text)?.coverageCauses).toEqual(["Recordation tax"]);
  });
  it.each([false, true])("conflicting replacement retains transfer causes when local coverage is %s", locallyCovered => {
    const p = pack(); zeroTaxes(p);
    p.coverage.localTopics = p.coverage.localTopics?.filter(entry => entry.topic === "disclosure");
    if (locallyCovered) coverLocal(p);
    const priced = statePackSchema.parse(taxPack("MD")); p.facts = priced.facts;
    const original = priced.rules[0], replacement = structuredClone(original);
    replacement.ruleId = "MD.conflicting.tax";
    if (replacement.effect.kind !== "tax") throw new Error("Fixture must be a tax");
    replacement.effect.componentId = "MD.conflicting.transfer";
    replacement.effect.combination = { groupId: "MD.different.group", mode: "replace", replacesComponentIds: ["MD.state.transfer"] };
    p.rules.push(original, replacement);
    const row = p.coverage.taxes.find(row => Object.keys(row.scope).length === 1 && row.taxKind === "transfer")!;
    row.zero = false; row.componentIds = ["MD.state.transfer", "MD.conflicting.transfer"];
    const result = evaluate(p, { ...facts, "money.consideration": confirmed(10000000), "events.closing": confirmed({ on: "2026-11-26", at: null, zone: null }) });
    expect(result.taxes!.lines.every(line => line.amountCents === null)).toBe(true);
    expect(result.taxes!.conflicts).toHaveLength(1);
    const causes = locallyCovered ? ["Transfer tax"] : ["Resale inspection/certificate", "Transfer tax"];
    expect(shared(result)).toHaveLength(1);
    expect(shared(result)[0].coverageCauses).toEqual(causes);
    const legacy = structuredClone(p);
    legacy.coverage.localTopics = legacy.coverage.localTopics?.map(({ topic, scopeField }) => ({ topic, scopeField }));
    const legacyResult = evaluate(legacy, { ...facts, "money.consideration": confirmed(10000000), "events.closing": confirmed({ on: "2026-11-26", at: null, zone: null }) });
    // Labels change presentation only, including around an existing conflict.
    expect(JSON.parse(JSON.stringify(result, (key, value) => key === "coverageCauses" ? undefined : value))).toEqual(legacyResult);
    if (!locallyCovered) expect(result.readiness!.gaps.find(gap => gap.text === text)?.coverageCauses).toEqual(causes);
    else expect(result.readiness!.gaps.find(gap => gap.text === text)).toBeUndefined();
    expect(result.readiness!.ready).toBe(false);
  });
  it("unlabelled legacy packs preserve their four-field gap envelopes", () => {
    const p = pack(); p.coverage.localTopics = p.coverage.localTopics?.map(({ topic, scopeField }) => ({ topic, scopeField }));
    expect(shared(evaluate(p))).toEqual([
      { text, ruleId: null, topic: "disclosure", askRole: "title" },
      { text, ruleId: null, topic: "funding", askRole: "title" },
    ]);
  });
  it("unions causes regardless of which metadata wins a text collision", () => {
    const gaps: StructuredGap[] = [
      { text, ruleId: null, topic: null, askRole: "title", coverageCauses: ["Transfer tax"] },
      { text, ruleId: "MD.rule", topic: "disclosure", askRole: "attorney", coverageCauses: ["Resale inspection/certificate"] },
    ];
    for (const input of [gaps, [...gaps].reverse()]) expect(deduplicateGaps(input)).toEqual([
      { ...gaps[1], coverageCauses: ["Resale inspection/certificate", "Transfer tax"] },
    ]);
  });
  it("rejects an oversized union instead of silently dropping causes", () => {
    const gap = { text, ruleId: null, topic: null, askRole: "title" as const };
    expect(() => deduplicateGaps([
      { ...gap, coverageCauses: Array.from({ length: 16 }, (_, i) => `Cause ${String(i).padStart(2, "0")}`) },
      { ...gap, coverageCauses: ["Seventeenth"] },
    ])).toThrow();
  });
});
