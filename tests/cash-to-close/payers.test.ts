import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nonTaxCostCategoryKeys } from "../../lib/cash-to-close/categories";
import { costPayerMapSchema } from "../../lib/cost-payers/model";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import { basePack, confirmed, rule } from "../fixtures/state-packs/builders";

const gap = "Customary payer: Not on file · Ask your title company";
function setup() {
  const raw = basePack();
  raw.rules.push(rule("PA.fixture.custom", { kind: "task", label: "Read fixture custom", requiredDocumentCode: null },
    { authorityKind: "custom", topic: "taxes", phase: "closing", askRole: "title", statement: "Synthetic residential convention, not guidance." }));
  const pack = statePackSchema.parse(raw), checks = pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
  const evaluation = createRuleEngine(pack, checks).evaluateRules({ "home.state": confirmed("PA", "census") }, "2026-11-27");
  const payerMap = { schemaVersion: 1 as const, state: "PA", rulesByCategory: Object.fromEntries(nonTaxCostCategoryKeys.map(key => [key, [] as string[]])) as Record<typeof nonTaxCostCategoryKeys[number], string[]> };
  return { pack, checks, payerMap, evaluation, packs: [pack], monetaryGuidanceAllowed: true };
}

describe("docs/specs/cash-to-close.md — RLT-115 customary payer guidance without allocation inference", () => {
  it("the actual RLT-115 PA map keeps every non-tax category Not on file without granting a source or allocation", async () => {
    const payerMap = costPayerMapSchema.parse(JSON.parse(readFileSync("data/cost-payers/PA.json", "utf8")));
    expect(payerMap.state).toBe("PA");
    expect(Object.keys(payerMap.rulesByCategory).sort()).toEqual([...nonTaxCostCategoryKeys].sort());
    for (const ids of Object.values(payerMap.rulesByCategory)) expect(ids).toEqual([]);
    const { resolveCustomaryPayers } = await import("../../lib/cash-to-close/payers");
    // Even an applicable synthetic custom rule cannot acquire a map binding.
    const result = resolveCustomaryPayers({ ...setup(), payerMap });
    expect(Object.keys(result)).toHaveLength(25);
    for (const category of nonTaxCostCategoryKeys) expect(result[category]).toEqual({ rules: [], gap });
  });
  it("every one of the 25 explicit empty categories retains the fixed payer gap", async () => {
    const input = setup();
    const { resolveCustomaryPayers } = await import("../../lib/cash-to-close/payers");
    const result = resolveCustomaryPayers(input);
    expect(Object.keys(result).sort()).toEqual([...nonTaxCostCategoryKeys].sort());
    for (const category of nonTaxCostCategoryKeys) expect(result[category]).toEqual({ rules: [], gap });
  });
  it("retains all applicable custom statements and never parses buyer, seller or a percentage into payer policy", async () => {
    const input = setup(); input.pack.rules.push({ ...input.pack.rules[0], ruleId: "PA.fixture.second", statement: "Practice varies; confirm the agreement." });
    input.payerMap.rulesByCategory.recording_services = ["PA.fixture.custom", "PA.fixture.second"];
    const checks = input.pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
    input.evaluation = createRuleEngine(input.pack, checks).evaluateRules({ "home.state": confirmed("PA", "census") }, "2026-11-27");
    const { resolveCustomaryPayers } = await import("../../lib/cash-to-close/payers");
    const result = resolveCustomaryPayers(input).recording_services;
    expect(result.gap).toBeNull();
    expect(result.rules.map(rule => rule.statement)).toEqual(["Synthetic residential convention, not guidance.", "Practice varies; confirm the agreement."]);
    expect(result.rules[0]).not.toHaveProperty("payer");
    expect(result.rules[0]).not.toHaveProperty("allocation");
  });
  it("a selected unchecked replacement does not fall back to a previously usable custom", async () => {
    const input = setup(); input.payerMap.rulesByCategory.recording_services = ["PA.fixture.custom"];
    input.pack.rules.push({ ...input.pack.rules[0], version: 2, effectiveFrom: "2026-01-01", status: "needs-re-check" });
    input.evaluation = createRuleEngine(input.pack, input.checks).evaluateRules({ "home.state": confirmed("PA", "census") }, "2026-11-27");
    expect(input.evaluation.proposals).toEqual([]);
    const { resolveCustomaryPayers } = await import("../../lib/cash-to-close/payers");
    expect(resolveCustomaryPayers(input).recording_services).toEqual({ rules: [], gap });
  });
  it("missing, invalid-reference or unauthorized guidance never promotes a map into authority", async () => {
    const input = setup(); input.payerMap.rulesByCategory.recording_services = ["PA.missing"];
    const { resolveCustomaryPayers } = await import("../../lib/cash-to-close/payers");
    for (const guidance of [input, { ...input, payerMap: null }, { ...input, monetaryGuidanceAllowed: false }])
      expect(resolveCustomaryPayers(guidance).recording_services).toEqual({ rules: [], gap });
  });
});
