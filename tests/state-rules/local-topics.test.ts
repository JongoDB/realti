import { describe, expect, it } from "vitest";
import { createRuleEngine, type RuleCheck } from "@/lib/state-rules/evaluate";
import { localScopeFields, ruleContentHash, statePackSchema, type Facts, type StatePack } from "@/lib/state-rules/model";
import { basePack, citation, confirmed, rule } from "../fixtures/state-packs/builders";

const localText = "Local rule not on file: ask your title company.";
function localPack() {
  const pack = basePack("MD");
  pack.facts.push({ key: "terms.stage", type: "enum", values: ["pre_offer", "under_contract"], label: "Transaction stage", askRole: "agent" });
  const scope = { state: "MD", countySubdivisionGeoid: "2403199999" };
  pack.rules.push(rule("MD.synthetic.local", { kind: "task", label: "Confirm the synthetic local requirement", requiredDocumentCode: null }, {
    topic: "disclosure", scope, appliesWhen: { eq: ["terms.stage", "under_contract"] }, askRole: "title",
  }));
  pack.coverage.topics.push({ topic: "disclosure", scope, status: "covered", ruleIds: ["MD.synthetic.local"], citations: [citation], reason: "Synthetic municipality research only.", askRole: "title" });
  return { ...pack, coverage: { ...pack.coverage, localTopics: [{ topic: "disclosure", scopeField: "countySubdivisionGeoid" }] } };
}
const facts = (): Facts => ({ "home.state": confirmed("MD"), "home.countySubdivisionGeoid": confirmed("2403199999", "census"), "terms.stage": confirmed("pre_offer") });
const checksFor = (pack: StatePack): RuleCheck[] => pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" }));
const evaluate = (pack: StatePack, input = facts(), checks = checksFor(pack)) => createRuleEngine(pack, checks).evaluateRules(input, "2026-11-12");
const localGaps = (result: ReturnType<typeof evaluate>) => result.gaps.filter(gap => gap.text === localText && gap.topic !== null);
function expectLocalGap(result: ReturnType<typeof evaluate>, topic = "disclosure") {
  const gap = { text: localText, ruleId: null, topic, askRole: "title" };
  expect(localGaps(result)).toContainEqual(gap);
  expect(result.readiness?.gaps).toContainEqual(gap);
  expect(result.readiness?.ready).toBe(false);
}

describe("docs/specs/state-rules.md and docs/specs/state-pa.md: RULES 36c local topic coverage", () => {
  it("A covered municipality stays covered before contract", () => {
    const pack = statePackSchema.parse(localPack());
    const checks = pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
    const result = createRuleEngine(pack, checks).evaluateRules(facts(), "2026-11-12");
    expect(pack.fixtureOnly).toBe(true);
    expect(result.proposals).toEqual([]);
    expect(localGaps(result)).toEqual([]);
    expect(result.readiness?.gaps.filter(gap => gap.text === localText && gap.topic !== null)).toEqual([]);
    expect(result.readiness?.fixtureOnly).toBe(true);
  });
  it("unknown transaction conditions ask for facts without losing researched local coverage", () => {
    const pack = statePackSchema.parse(localPack()), input = facts(); delete input["terms.stage"];
    const result = evaluate(pack, input);
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleId: "MD.synthetic.local", missing: ["terms.stage"] }));
    expect(result.proposals).toEqual([]);
    expect(localGaps(result)).toEqual([]);
    expect(result.readiness?.gaps.filter(gap => gap.text === localText && gap.topic !== null)).toEqual([]);
  });
  it("a statewide rule never covers an unresearched municipality and statewide guidance remains", () => {
    const raw = localPack();
    raw.rules.push(rule("MD.synthetic.statewide", { kind: "task", label: "Synthetic state guidance", requiredDocumentCode: null }, { topic: "disclosure" }));
    raw.coverage.topics.push({ ...raw.coverage.topics[0], scope: { state: "MD" }, ruleIds: ["MD.synthetic.statewide"] });
    const pack = statePackSchema.parse(raw), input = { ...facts(), "home.countySubdivisionGeoid": confirmed("2403188888", "census") };
    const result = evaluate(pack, input);
    expect(result.proposals.map(item => item.rule.ruleId)).toContain("MD.synthetic.statewide");
    expectLocalGap(result);
  });
  it.each(["row", "rule"])("both the coverage %s and referenced rule need the exact local scope", part => {
    const raw = localPack();
    if (part === "row") raw.coverage.topics[0].scope = { state: "MD" };
    else raw.rules[0].scope = { state: "MD" };
    expectLocalGap(evaluate(statePackSchema.parse(raw)));
  });
  it.each(["missing", "other"])("%s geographic identity cannot prove local coverage", kind => {
    const input = facts();
    if (kind === "missing") delete input["home.countySubdivisionGeoid"];
    else input["home.countySubdivisionGeoid"] = confirmed("2403188888", "census");
    expectLocalGap(evaluate(statePackSchema.parse(localPack()), input));
  });
  it("every other qualifier on both scopes must match", () => {
    const raw = localPack();
    Object.assign(raw.rules[0], { scope: { state: "MD", countySubdivisionGeoid: "2403199999", placeGeoid: "2499999" } });
    const input = { ...facts(), "home.placeGeoid": confirmed("2488888", "census") };
    expectLocalGap(evaluate(statePackSchema.parse(raw), input));
  });
  it.each(["needs-re-check", "retired", "expired", "unchecked", "mismatch", "wrong_hash", "absent"])("%s rules supply no local coverage even before contract", kind => {
    const pack = statePackSchema.parse(localPack());
    if (kind === "needs-re-check" || kind === "retired") pack.rules[0].status = kind;
    if (kind === "expired") pack.rules[0].effectiveTo = "2026-11-12";
    const checks = checksFor(pack);
    if (kind === "mismatch") checks[0] = { ...checks[0], result: "mismatch" };
    if (kind === "wrong_hash") checks[0].contentHash = "0".repeat(64);
    if (kind === "absent") pack.rules = [];
    expectLocalGap(evaluate(pack, facts(), kind === "unchecked" ? [] : checks));
  });
  it("a newer unchecked version cannot fall back to a checked local predecessor", () => {
    const pack = statePackSchema.parse(localPack());
    const checks = checksFor(pack);
    pack.rules.push({ ...structuredClone(pack.rules[0]), version: 2 });
    expectLocalGap(evaluate(pack, facts(), checks));
  });
  it.each(["covered", "not_applicable"] as const)("local %s rows require matching checked referenced rules", status => {
    const raw = localPack(); raw.coverage.topics[0].status = status;
    const pack = statePackSchema.parse(raw);
    expect(localGaps(evaluate(pack))).toEqual([]);
    expectLocalGap(evaluate(pack, facts(), []));
    pack.coverage.topics[0].ruleIds = [];
    expectLocalGap(evaluate(pack));
  });
  it("a cited law-backed exception covers without requiring its transaction condition", () => {
    const raw = localPack(); raw.coverage.topics[0].status = "not_applicable";
    raw.rules[0].authorityKind = "law";
    const result = evaluate(statePackSchema.parse(raw));
    expect(localGaps(result)).toEqual([]);
    expect(result.proposals).toEqual([]);
    const applicable = evaluate(statePackSchema.parse(raw), { ...facts(), "terms.stage": confirmed("under_contract") });
    expect(applicable.proposals).toContainEqual(expect.objectContaining({ rule: expect.objectContaining({ ruleId: "MD.synthetic.local", authorityKind: "law", effect: expect.objectContaining({ kind: "task" }) }) }));
  });
  it.each(["uncited", "stale", "different municipality"])("a %s rule cannot supply a local not_applicable exception", kind => {
    const raw = localPack(); raw.coverage.topics[0].status = "not_applicable";
    raw.rules[0].authorityKind = "law";
    if (kind === "uncited") raw.coverage.topics[0].ruleIds = [];
    if (kind === "different municipality") Object.assign(raw.rules[0], { scope: { state: "MD", countySubdivisionGeoid: "2403188888" } });
    const pack = statePackSchema.parse(raw);
    if (kind === "stale") pack.rules[0].status = "needs-re-check";
    expectLocalGap(evaluate(pack));
  });
  it("a missing selector event remains unknown and never falls back to the wall clock", () => {
    const raw = localPack();
    raw.facts.push({ key: "events.contractEffective", type: "event", label: "Contract effective date", countsFromKey: "contract_effective", askRole: "agent" });
    Object.assign(raw.rules[0], { effectiveAt: { eventKey: "events.contractEffective" } });
    const pack = statePackSchema.parse(raw);
    expectLocalGap(evaluate(pack));
    const input = { ...facts(), "events.contractEffective": confirmed({ on: "2026-11-02", at: null, zone: null }) };
    expect(localGaps(evaluate(pack, input))).toEqual([]);
  });
  it("preserves every declared topic when their local gaps share the ordinary tax gap text", () => {
    const raw = localPack(); raw.coverage.localTopics.push({ topic: "funding", scopeField: "schoolDistrictGeoid" });
    const pack = statePackSchema.parse(raw), input = facts(); delete input["home.countySubdivisionGeoid"];
    const result = evaluate(pack, input);
    expectLocalGap(result);
    expectLocalGap(result, "funding");
  });
  it.each(localScopeFields)("%s is an independent exact-scope requirement", scopeField => {
    const ids = { countyFips: "24031", countySubdivisionGeoid: "2403199999", placeGeoid: "2499999", schoolDistrictGeoid: "2499999", elementarySchoolDistrictGeoid: "2488888", secondarySchoolDistrictGeoid: "2477777", tractGeoid: "24031999999" };
    const raw = localPack(), scope = { state: "MD", [scopeField]: ids[scopeField] };
    raw.coverage.localTopics[0].scopeField = scopeField;
    raw.coverage.topics[0].scope = scope; Object.assign(raw.rules[0], { scope });
    const pack = statePackSchema.parse(raw), input: Facts = { "home.state": confirmed("MD"), [`home.${scopeField}`]: confirmed(ids[scopeField], "census"), "terms.stage": confirmed("pre_offer") };
    expect(localGaps(evaluate(pack, input))).toEqual([]);
    delete input[`home.${scopeField}`];
    expectLocalGap(evaluate(pack, input));
  });
  it("Census-confirmed non-place skips only the place target; unavailable and household assertions do not", () => {
    const raw = localPack(); raw.coverage.localTopics[0].scopeField = "placeGeoid";
    const pack = statePackSchema.parse(raw);
    expect(localGaps(evaluate(pack, { ...facts(), "home.placeStatus": confirmed("not_in_place", "census") }))).toEqual([]);
    expectLocalGap(evaluate(pack, { ...facts(), "home.placeStatus": confirmed("unavailable", "census") }));
    expectLocalGap(evaluate(pack, { ...facts(), "home.placeStatus": confirmed("not_in_place") }));
  });
  it("one district never covers another declared field", () => {
    const raw = localPack(); raw.coverage.localTopics.push({ topic: "disclosure", scopeField: "schoolDistrictGeoid" });
    const pack = statePackSchema.parse(raw);
    expectLocalGap(evaluate(pack, { ...facts(), "home.schoolDistrictGeoid": confirmed("2499999", "census") }));
  });
  it("unlisted topics retain statewide not_applicable behavior", () => {
    const raw = localPack(); raw.coverage.topics.push({ topic: "funding", scope: { state: "MD" }, status: "not_applicable", ruleIds: [], citations: [citation], reason: "Synthetic statewide absence evidence", askRole: "title" });
    const result = evaluate(statePackSchema.parse(raw));
    expect(result.gaps.some(gap => gap.topic === "funding")).toBe(false);
    expect(result.readiness?.gaps.some(gap => gap.topic === "funding")).toBe(false);
  });
  it("rejects duplicate pairs and unknown declaration fields or values without defaulting absence", () => {
    const raw = localPack();
    for (const localTopics of [[...raw.coverage.localTopics, ...raw.coverage.localTopics], [{ topic: "invented", scopeField: "countyFips" }], [{ topic: "disclosure", scopeField: "zip" }], [{ topic: "disclosure", scopeField: "countyFips", extra: true }]]) {
      expect(statePackSchema.safeParse({ ...raw, coverage: { ...raw.coverage, localTopics } }).success).toBe(false);
    }
    expect(statePackSchema.parse(basePack("MD")).coverage).not.toHaveProperty("localTopics");
  });
});
