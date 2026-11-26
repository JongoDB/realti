import { afterEach, describe, expect, it, vi } from "vitest";
import type { homes, PlanFacts } from "@/lib/db/schema";
import { addressKey, emptyFacts, newLookup } from "@/lib/jurisdictions/model";
import { emptyIntake } from "@/lib/plans/model";
import { proposePlan } from "@/lib/plans/proposals";
import * as rules from "@/lib/state-rules/evaluate";
import { toRulesFacts } from "@/lib/state-rules/intake-adapter";
import { ruleContentHash, statePackSchema, topics, type StatePack } from "@/lib/state-rules/model";
import { basePack, citation, confirmed, rule } from "../fixtures/state-packs/builders";

const now = new Date("2026-11-12T12:00:00Z");
const researched = "2403199999", uncovered = "2403188888";
const localText = "Local rule not on file: ask your title company.";
const localGap = { text: localText, ruleId: null, topic: "disclosure", askRole: "title" };

function pack(declareLocalTopics = true): StatePack {
  const raw = basePack("MD");
  raw.facts.push({ key: "terms.stage", type: "enum", values: ["pre_offer", "under_contract"], label: "Synthetic transaction stage", askRole: "agent" });
  const scope = { state: "MD", countySubdivisionGeoid: researched };
  raw.rules.push(rule("MD.synthetic.local", { kind: "task", label: "Confirm the synthetic local requirement", requiredDocumentCode: null }, {
    topic: "disclosure", scope, appliesWhen: { eq: ["terms.stage", "under_contract"] }, askRole: "title",
  }));
  raw.coverage.topics.push({ topic: "disclosure", scope, status: "covered", ruleIds: ["MD.synthetic.local"], citations: [citation], reason: "Synthetic municipality research only.", askRole: "title" });
  // Synthetic zero-cost rows isolate the topic gap; they are never importable
  // evidence. The collision test removes them to exercise actual tax gaps too.
  for (const taxScope of [{ state: "MD" }, { state: "MD", countyFips: "24031" }, { state: "MD", placeGeoid: "2499999" },
    { state: "MD", countySubdivisionGeoid: researched }, { state: "MD", countySubdivisionGeoid: uncovered }]) {
    for (const taxKind of ["transfer", "recordation", "excise"]) raw.coverage.taxes.push({ scope: taxScope, taxKind, componentIds: [], zero: true, citations: [citation], reason: "Synthetic zero-cost fixture; no real tax evidence." });
  }
  return statePackSchema.parse({ ...raw, coverage: { ...raw.coverage, ...(declareLocalTopics ? { localTopics: [{ topic: "disclosure", scopeField: "countySubdivisionGeoid" }] } : {}) } });
}
function home(subdivision = uncovered) {
  const value = { ...emptyFacts, id: "00000000-0000-4000-8000-000000000114", addressLine: "Synthetic local coverage home", city: "Fixture city", state: "MD", zip: "00000",
    jurisdictionState: "MD", stateFips: "24", countyFips: "24031", countySubdivisionGeoid: subdivision, placeGeoid: "2499999",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "resolved", placeStatus: "present", resolvedAt: now.toISOString() },
  } as typeof homes.$inferSelect;
  value.jurisdictionAddressKey = addressKey(value);
  return value;
}
function purchase(target: ReturnType<typeof home>, stage: "pre_offer" | null = "pre_offer"): PlanFacts {
  const intake = emptyIntake();
  intake.contextHomeId = target.id;
  intake.household["household.financing"] = { ...confirmed("cash"), recordedByUserId: null };
  if (stage) intake.homes[target.id] = { [addressKey(target)]: { "terms.stage": { ...confirmed(stage), recordedByUserId: null } } };
  return { financing_type: "cash", intake };
}
function proposals(current: StatePack, target = home(), stage: "pre_offer" | null = "pre_offer") {
  const facts = purchase(target, stage);
  const checks = current.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
  const engine = rules.createRuleEngine(current, checks);
  const evaluation = engine.evaluateRules(toRulesFacts(facts, target, current), "2026-11-12");
  // PLAN deliberately rejects fixture packs. Pass the real fixture evaluator's
  // result across its factory seam, without accepting that pack as guidance or
  // changing the production evidence loader, permissions, or readiness.
  const factory = vi.spyOn(rules, "createRuleEngine").mockReturnValue({ ...engine, evaluateRules: () => evaluation });
  const result = proposePlan({ facts, home: target, packs: [current], checks, privateUse: false, now });
  expect(factory).toHaveBeenCalledWith([], checks);
  factory.mockRestore();
  expect(current.fixtureOnly).toBe(true);
  expect(result.evaluation.readiness?.fixtureOnly).toBe(true);
  expect(result.evaluation.readiness?.ready).toBe(false);
  expect(result.candidates.filter(candidate => candidate.originKind === "rule")).toEqual([]);
  return { evaluation, result };
}

describe("docs/specs/plan.md and docs/specs/state-pa.md — local topic gap compatibility", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("an uncovered municipality produces one buyer-owned pre-offer title-company follow-up", () => {
    const { evaluation, result } = proposals(pack());
    expect(evaluation.gaps).toContainEqual(localGap);
    expect(evaluation.readiness?.gaps).toContainEqual(localGap);
    const followUps = result.candidates.filter(candidate => candidate.generatedFields.fullText === localText);
    expect(followUps).toHaveLength(1);
    expect(followUps[0]).toMatchObject({ originKind: "gap", phase: "pre_offer", materialize: true, generatedFields: {
      title: localText, fullText: localText, ownerRole: "buyer", domain: "general", askRole: "title", order: topics.indexOf("disclosure"),
      reason: "Some information is not on file. Ask your title company to confirm it before relying on this part of the Plan.",
    } });
    expect(result.later.some(candidate => "generatedFields" in candidate && candidate.generatedFields.fullText === localText)).toBe(false);
  });
  it.each(["pre_offer", null] as const)("researched coverage remains complete when transaction stage is %s", stage => {
    const { evaluation, result } = proposals(pack(), home(researched), stage);
    expect(evaluation.proposals).toEqual([]);
    expect(evaluation.gaps.filter(gap => gap.text === localText)).toEqual([]);
    expect(evaluation.readiness?.gaps.filter(gap => gap.text === localText)).toEqual([]);
    expect(result.candidates.some(candidate => candidate.generatedFields.fullText === localText)).toBe(false);
    if (stage === null) expect(evaluation.unknown).toContainEqual(expect.objectContaining({ ruleId: "MD.synthetic.local", missing: ["terms.stage"] }));
  });
  it("local-topic and tax gaps with the same text retain the topic and create one follow-up", () => {
    const current = pack(); current.coverage.taxes = [];
    const { evaluation, result } = proposals(current);
    expect(evaluation.taxes?.gaps).toContain(localText);
    expect(evaluation.gaps.filter(gap => gap.text === localText)).toEqual([localGap]);
    expect(evaluation.readiness?.gaps).toContainEqual(localGap);
    const followUps = result.candidates.filter(candidate => candidate.generatedFields.fullText === localText);
    expect(followUps).toHaveLength(1);
    expect(followUps[0]).toMatchObject({ phase: "pre_offer", materialize: true, generatedFields: { askRole: "title", ownerRole: "buyer", order: topics.indexOf("disclosure") } });
  });
  it("a legacy pack keeps the optional field absent and preserves baseline candidate input hashes", () => {
    const current = pack(false);
    expect(current.coverage).not.toHaveProperty("localTopics");
    const { evaluation, result } = proposals(current);
    expect(evaluation.gaps).not.toContainEqual(localGap);
    expect(result.candidates.some(candidate => candidate.generatedFields.fullText === localText)).toBe(false);
    // Captured from 5ec9af382fe2e795e6400e047d472c2581933219 using its
    // parser/evaluator/proposal code and 14 transitive lib modules in a VM.
    // Only pack(false), home(), purchase() above supplied current fixture data:
    // fixture AST SHA-256 fb45196eb7dff0639687dac42b5f9e9320f1b20020f6e11e41da8ce27d2a4e4d.
    // The baseline used the same actual-evaluation factory seam, never a
    // fixture-to-guidance permission change or a current-code-generated golden.
    expect(result.candidates).toHaveLength(13);
    expect(Object.fromEntries(result.candidates.map(candidate => [candidate.semanticKey, candidate.inputHash]))).toEqual({
      buyer_agreement: "6aeeac4df90266e043e2e6fec0837887b2b48170a2a7e41d4c941adf0092b299",
      cash_to_close: "09784d71d451987ae1c730d0b22cc193686df3e992bbb8dd22305070761084b6",
      assistance: "98efd9744407a87d73f67d489b72c7d4f5c8713fc7b8df12c7a7a0e6d7cbf961",
      title_contact: "40c28416d39291f6370860d320886edb453ea41e6cb8d0b96f8b711efb4c06be",
      "gap:8a79003f6c80992920a34d260c0bb10a1baded398123546dfc896cfad15093d6": "5bdeb19bdc62fa044d201690faf15d383241bfdd99c148e6b9319830205edce9",
      "gap:6ac7b29ec7f13c490b2e1a1ed8777117ec1011381fb8a70913b8bb550c84b505": "cdab3765f79be0b91e5f08131cd3e76b0d84009a29fced17ea748948b4952a70",
      "gap:e0f738d76d86b66dd1d11eb96c7b2facdf19f774af1e4e23d595eb0800c82e94": "8cbf75892cc97eb7be55196a554e1bd064e4b9657d374b741670aab71e340ab3",
      "gap:61a5b75a8e3dab507e3e473dd646018823c3e008c41cdbd31fef270a84f6e4e6": "9334678e5338cc2f9ff8b8bb67456f2a74cc846d1918e38280c561aa1d984177",
      "gap:22a7a7450992e9db818e517b41c2063c943de06ee5efd5a5d8bae19cc0759c16": "e5e0beafadfe797745ab64498fd559a98af19ae8b6f459ff9f03adf88e77edce",
      "gap:ab9058888d16e60297b605f1098d3ea090ae003b250c666de997227a41ff059c": "0c3d0f0b4780cb424116d6423873064b07faa2d38225e97b8228ea2fc37150c9",
      "gap:a05bd4a5476762972e617fdc9d499e99a42b809521d6c97390a35b9c503a725b": "a169cf712a59b0caf66e57f39e3ee1b509546f25a275107519c61014216381a0",
      "gap:e980e30b7c9f47998eabfc27802a8c46b76ca9c248d1f96bd6ef6b5bfe3bfa0f": "fc92990faf0cf23d7df6820d05d9f378763342a6d293333000d3e4c6f7ed4d9a",
      "gap:36ba1c958edfdd8ef1dc4063030b8252b4c8f747f2a25ee42d325af6ec899a55": "b84b34d389b014581d8e4e13095597e3e32e3af58f16fc5c5a944d4b955b7330",
    });
  });
});
