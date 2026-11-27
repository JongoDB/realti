import { describe, expect, it } from "vitest";
import type { EstimateInput, CostEntry, GuidanceInput } from "../../lib/cash-to-close/model";
import type { RuleCosts, RuleReference } from "../../lib/cash-to-close/rules";

import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import { nonTaxCostCategoryKeys } from "../../lib/cash-to-close/categories";
import { citation, confirmed, taxPack } from "../fixtures/state-packs/builders";

const hash = "a".repeat(64);
const input = (costs: CostEntry[]): EstimateInput => ({
  calculatedAt: "2026-11-27T12:00:00.000Z", price: null, financing: "conventional", downPayment: null,
  costs, notApplicable: [], deposits: [], credits: [], noDeposits: true, noCredits: true, noAdditionalCosts: false,
});
const entry = (category: CostEntry["category"], cents: number, extra: Partial<CostEntry> = {}): CostEntry => ({
  id: crypto.randomUUID(), category, label: "Synthetic disclosed service", lowCents: cents, highCents: cents, timing: "settlement",
  sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "E", leItem: category }, basisHash: hash, ...extra,
});

// Synthetic already-authorized projection only, not a statement of actual law.
const taxReference = (): RuleReference => ({
  kind: "tax", ruleId: "ZZ.transfer", version: 1, statement: "Synthetic tax reference", reason: "Synthetic coverage test",
  citations: [{ sourceId: "synthetic-source", snapshotHash: hash, quote: "Synthetic fixture only.", locator: { section: "Synthetic section", page: null } }],
  sources: [], exemptions: [],
  authorityKind: "custom", status: "AI-drafted", effectiveFrom: null, effectiveTo: null, verifiedAt: null, warnings: ["Synthetic source warning"],
  componentId: "synthetic.transfer", taxKind: "transfer", scope: { state: "PA" }, combination: { groupId: "synthetic", mode: "add", replacesComponentIds: [] }, effectiveOn: "2026-11-27",
  ordinaryCents: 400_000, amountCents: 400_000, buyerCents: 400_000, sellerCents: 0, allocationBasis: "customary", statutoryLiability: null,
  customarySplit: null, possible: [], appliedExemption: null, negotiatedBuyerBpsFact: null, assumptions: [], gaps: [], conflicts: [], questions: [], fee: null,
  monetaryGuidanceAllowed: true, included: true,
});
const projected = (): RuleCosts => ({
  lines: [
    { id: "rule:ZZ.transfer:1", componentId: "synthetic.transfer", citations: [], category: "transfer_taxes", lowCents: 400_000, highCents: 400_000, timing: "settlement", ruleId: "ZZ.transfer", version: 1 },
    { id: "rule:ZZ.recordation:1", componentId: "synthetic.recordation", citations: [], category: "recordation_taxes", lowCents: 20_000, highCents: 20_000, timing: "settlement", ruleId: "ZZ.recordation", version: 1 },
    { id: "rule:ZZ.excise:1", componentId: "synthetic.excise", citations: [], category: "excise_taxes", lowCents: 5_000, highCents: 5_000, timing: "settlement", ruleId: "ZZ.excise", version: 1 },
  ], references: [taxReference()], gaps: ["Synthetic local coverage is not on file."] ,
});

function actualEngineCase(): { input: EstimateInput; guidance: GuidanceInput } {
  // Fictional rate and zero coverage are explicitly synthetic calculator fixtures.
  const pack = statePackSchema.parse(taxPack());
  const effect = pack.rules[0].effect;
  if (effect.kind !== "tax") throw new Error("Expected synthetic tax");
  effect.formula = { kind: "rate", numerator: 2, denominator: 100 };
  for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }]) {
    for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const stateTransfer = !Object.hasOwn(scope, "countyFips") && taxKind === "transfer";
      pack.coverage.taxes.push({ scope, taxKind, componentIds: stateTransfer ? ["PA.state.transfer"] : [], zero: !stateTransfer, citations: [citation], reason: "Synthetic coverage only" });
    }
  }
  const parsed = statePackSchema.parse(pack);
  const evaluation = createRuleEngine(parsed, parsed.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }))).evaluateRules({
    "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42003", "census"), "home.placeStatus": confirmed("not_in_place", "census"),
    "household.firstTimeBuyer": confirmed(false), "money.consideration": confirmed(40_000_000, "professional_confirmed"), "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }),
  }, "2026-11-27");
  expect(evaluation.taxes).toMatchObject({ buyerCents: 400_000, gaps: [], conflicts: [] });
  const settlement = entry("settlement_services", 100_000, { sourceRef: { kind: "professional_report", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
  return { input: { ...input([settlement]), price: { kind: "entered", amountCents: 40_000_000, sourceRef: { kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null }, basisHash: hash },
    downPayment: { mode: "bps", value: 2000 }, notApplicable: nonTaxCostCategoryKeys.filter(category => category !== "settlement_services"), noAdditionalCosts: true },
    guidance: { evaluation, packs: [parsed], monetaryGuidanceAllowed: true, payerMap: null } };
}

describe("docs/specs/cash-to-close.md: Loan Estimate mapping and precedence", () => {
  it("LE aggregates replace rather than duplicate calculated charges.", async () => {
    const transfer = entry("transfer_taxes", 380_000, { covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: true } });
    const recording = entry("recording_services", 30_000, { covers: { componentIds: ["synthetic.recordation"], categories: ["recording_services"], confirmed: true } });
    const separateRecording = entry("recording_services", 12_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const before = projected();
    const original = structuredClone(before);
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([transfer, recording, separateRecording]), before);
    expect(result.costs.map(cost => cost.id)).toEqual([transfer.id, recording.id]);
    expect(result.ruleLines.map(line => line.id)).toEqual(["rule:ZZ.excise:1"]);
    expect(result.gaps).toContain("Synthetic local coverage is not on file.");
    expect(result.references).toEqual(before.references);
    expect(result.references[0]).toMatchObject({ buyerCents: 400_000, allocationBasis: "customary", warnings: ["Synthetic source warning"], citations: taxReference().citations });
    expect(result.replacements[0]).toMatchObject({ costId: transfer.id, componentIds: ["synthetic.transfer"], label: "Entered from Loan Estimate · Used instead of the calculated buyer share" });
    expect(before).toEqual(original);
  });
  it("keeps an ambiguous LE aggregate but excludes only its potentially duplicated RULES components", async () => {
    const transfer = entry("transfer_taxes", 380_000, { covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: false } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([transfer]), projected());
    expect(result.costs).toEqual([transfer]);
    expect(result.ruleLines.map(line => line.id)).toEqual(["rule:ZZ.recordation:1", "rule:ZZ.excise:1"]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.gaps).toContain("Synthetic local coverage is not on file.");
  });

  it.each(["2026-11-27", "2026-11-26"])("rejects duplicate LE source items, including conflicting document dates (%s)", async date => {
    const first = entry("loan_origination", 80_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "A", leItem: "Origination fee" } });
    const second = entry("loan_origination", 70_000, { sourceRef: { kind: "loan_estimate", sourceDate: date, leSection: "a", leItem: "  ORIGINATION  FEE " } });
    const distinct = entry("appraisal", 60_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "B", leItem: "Appraisal" } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([first, second, distinct]), projected());
    expect(result.costs).toEqual([distinct]);
    expect(result.gaps).toContain("Duplicate Loan Estimate source item · Review the selected document");
  });

  it.each(["B", "C"])("keeps lender title in LE %s and owner title in H without a simultaneous-issue premium adjustment", async section => {
    const lender = entry("lender_title_policy", 180_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: section, leItem: "Lender policy" } });
    const owner = entry("owner_title_policy", 50_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "H", leItem: "Owner policy" } });
    const alternative = entry("title_bundle", 190_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([lender, owner, alternative]), titleLayout: "loan_estimate", titleCoverage: { policies: "both", search: "no", settlement: "no", addOns: "no" } }, projected());
    expect(result.costs).toEqual([lender, owner]);
    expect(result.excludedCosts).toContainEqual({ cost: alternative, reason: "layout_alternative" });
  });

  it("chooses a quote layout without adding alternate LE premiums or separately entered included services", async () => {
    const quote = entry("title_bundle", 200_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const lender = entry("lender_title_policy", 180_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "B", leItem: "Lender policy" } });
    const search = entry("title_search", 20_000, { sourceRef: quote.sourceRef });
    const settlement = entry("settlement_services", 30_000, { sourceRef: quote.sourceRef });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([quote, lender, search, settlement]), titleLayout: "quote", titleCoverage: { policies: "both", search: "yes", settlement: "yes", addOns: "yes" } }, projected());
    expect(result.costs).toEqual([quote]);
    expect(result.excludedCosts).toEqual([{ cost: lender, reason: "layout_alternative" }, { cost: search, reason: "bundled" }, { cost: settlement, reason: "bundled" }]);
  });

  it("excludes unknown mixed title layouts without dropping unrelated disclosed costs", async () => {
    const quote = entry("title_bundle", 200_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const owner = entry("owner_title_policy", 50_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "H", leItem: "Owner policy" } });
    const appraisal = entry("appraisal", 60_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "B", leItem: "Appraisal" } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([quote, owner, appraisal]), titleLayout: "unknown" }, projected());
    expect(result.costs).toEqual([appraisal]);
    expect(result.gaps).toContain("Title layout: Not on file · Ask your title company");
  });

  it("keeps a selected title quote incomplete when service inclusions are unknown", async () => {
    const quote = entry("title_bundle", 200_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const search = entry("title_search", 20_000, { sourceRef: quote.sourceRef });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([quote, search]), titleLayout: "quote", titleCoverage: { policies: "unknown", search: "unknown", settlement: "unknown", addOns: "unknown" } }, projected());
    expect(result.costs).toEqual([quote]);
    expect(result.gaps).toContain("Title add-ons: Not on file · Ask your title company");
    expect(result.excludedCosts).toContainEqual({ cost: search, reason: "ambiguous_overlap" });
  });

  it("rejects misplaced lender and owner title lines instead of inferring placement from their labels", async () => {
    const lender = entry("lender_title_policy", 180_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "H", leItem: "Lender policy" } });
    const owner = entry("owner_title_policy", 50_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "C", leItem: "Owner policy" } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([lender, owner]), titleLayout: "loan_estimate" }, projected());
    expect(result.costs).toEqual([]);
    expect(result.gaps).toContain("Loan Estimate title placement needs review · Ask your title company");
  });

  it("uses an explicit provider replacement instead of a non-title LE group", async () => {
    const le = entry("loan_origination", 80_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "A", leItem: "Origination" } });
    const quote = entry("loan_origination", 70_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["loan_origination"], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([le, quote]), projected());
    expect(result.costs).toEqual([quote]);
    expect(result.excludedCosts).toContainEqual({ cost: le, reason: "replaced" });
  });

  it("does not invent the government charges covered by an E aggregate", async () => {
    const transfer = entry("transfer_taxes", 380_000);
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([transfer]), projected());
    expect(result.costs).toEqual([transfer]);
    expect(result.ruleLines).toEqual([]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.references[0].buyerCents).toBe(400_000);
  });

  it("excludes overlapping aggregate claims until their covered components are resolved", async () => {
    const a = entry("transfer_taxes", 380_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "E", leItem: "Transfer Taxes" }, covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: true } });
    const b = entry("recording_services", 30_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "E", leItem: "Recording Fees and Other Taxes" }, covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([a, b]), projected());
    expect(result.costs).toEqual([]);
    expect(result.ruleLines.map(line => line.id)).toEqual(["rule:ZZ.recordation:1", "rule:ZZ.excise:1"]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
  });

  it("does not replace a current calculated charge with an entry needing confirmation", async () => {
    const pending = entry("transfer_taxes", 380_000, { needsConfirmation: true, covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([pending]), projected());
    expect(result.ruleLines).toEqual(projected().lines);
  });

  it("keeps blank transfer lines unknown and whole-form totals display-only", async () => {
    const displayTotals: EstimateInput["displayTotals"] = [{ kind: "closing_costs", amountCents: 900_000, sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "J", leItem: "Total Closing Costs" } }];
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([]), displayTotals }, projected());
    expect(result.costs).toEqual([]);
    expect(result.ruleLines).toEqual(projected().lines);
    expect(result.gaps).toContain("Synthetic local coverage is not on file.");
    expect(result.displayTotals).toEqual(displayTotals);
  });

  it("clears only the exact eligible bound fee allocation gap and preserves its price-credit evidence", async () => {
    const { ruleFeeGap } = await import("../../lib/cash-to-close/rules");
    const reference: RuleReference = { ...taxReference(), kind: "fee", ruleId: "ZZ.price-credit", componentId: null, taxKind: null, fee: { amountCents: 20_000, recipient: "seller", refundable: "conditional", creditedAtClosing: "yes", paymentPeriodRuleId: null } };
    const cost = entry("other_settlement_costs", 10_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, ruleBinding: { ruleId: reference.ruleId, version: 1 }, timing: "already_paid", creditConfirmation: { role: "title", confirmedOn: "2026-11-27", notAlreadyIncluded: true } });
    const guidance: RuleCosts = { lines: [], references: [reference], gaps: [ruleFeeGap(reference.ruleId, 1), ruleFeeGap("ZZ.unbound", 1), "Synthetic source warning"] };
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([cost]), guidance);
    expect(result.costs).toEqual([cost]);
    expect(result.references).toEqual([reference]);
    expect(result.gaps).toEqual([ruleFeeGap("ZZ.unbound", 1), "Synthetic source warning"]);
  });

  it.each(["wrong version", "needs confirmation", "unknown timing", "unknown source date", "denied reference"])("keeps fee allocation unresolved with %s", async fault => {
    const { ruleFeeGap } = await import("../../lib/cash-to-close/rules");
    const reference: RuleReference = { ...taxReference(), kind: "fee", ruleId: "ZZ.price-credit", componentId: null, taxKind: null, fee: { amountCents: 20_000, recipient: "seller", refundable: "conditional", creditedAtClosing: "yes", paymentPeriodRuleId: null } };
    const cost = entry("other_settlement_costs", 10_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: fault === "unknown source date" ? null : "2026-11-27", leSection: null, leItem: null }, ruleBinding: { ruleId: reference.ruleId, version: fault === "wrong version" ? 2 : 1 }, needsConfirmation: fault === "needs confirmation", timing: fault === "unknown timing" ? "unknown" : "settlement" });
    if (fault === "denied reference") reference.monetaryGuidanceAllowed = false;
    const gap = ruleFeeGap(reference.ruleId, 1);
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    expect(resolveCostPrecedence(input([cost]), { lines: [], references: [reference], gaps: [gap] }).gaps).toContain(gap);
  });

  it.each([["prepaid_interest", "F"], ["prepaid_homeowners_insurance", "F"], ["initial_escrow", "G"]] as const)("keeps the entered %s figure in LE %s without manufacturing a period", async (category, section) => {
    const cost = entry(category, 12_345, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: section, leItem: category } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    expect(resolveCostPrecedence(input([cost]), projected()).costs).toEqual([cost]);
  });

  it("does not add two unselected alternative title bundles", async () => {
    const first = entry("title_bundle", 200_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const second = entry("title_bundle", 210_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-26", leSection: null, leItem: null } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...input([first, second]), titleLayout: "quote", titleCoverage: { policies: "both", search: "yes", settlement: "yes", addOns: "yes" } }, projected());
    expect(result.costs).toEqual([]);
    expect(result.gaps).toContain("Title layout: Not on file · Ask your title company");
    expect(result.excludedCosts.map(row => row.cost)).toEqual([first, second]);
  });

  it.each(["recording_services", "transfer_taxes"] as const)("an explicitly selected provider quote replaces the LE %s aggregate and inherits its covered components", async category => {
    const componentId = category === "recording_services" ? "synthetic.recordation" : "synthetic.transfer";
    const aggregate = entry(category, 38_000, { covers: { componentIds: [componentId], categories: [category], confirmed: true } });
    const quote = entry(category, 35_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: [category], confirmed: true } });
    const guidance = projected(), original = structuredClone(guidance);
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    for (const selected of [[aggregate, quote], [quote, aggregate]]) {
      const result = resolveCostPrecedence(input(selected), guidance);
      expect(result.costs).toEqual([quote]);
      expect(result.ruleLines.map(line => line.componentId)).toEqual(category === "recording_services" ? ["synthetic.transfer", "synthetic.excise"] : ["synthetic.recordation", "synthetic.excise"]);
      expect(result.excludedCosts).toContainEqual({ cost: aggregate, reason: "replaced" });
      expect(result.replacements).toContainEqual({ costId: quote.id, componentIds: [componentId], replacedCostIds: [aggregate.id], coveredCategories: [category], calculatedBuyerShare: { lowCents: category === "recording_services" ? 20_000 : 400_000, highCents: category === "recording_services" ? 20_000 : 400_000 }, difference: { lowCents: category === "recording_services" ? 15_000 : -365_000, highCents: category === "recording_services" ? 15_000 : -365_000 }, label: "Entered provider quote · Used instead of the corresponding Loan Estimate group" });
      expect(result.references).toEqual(original.references);
      expect(result.gaps).toEqual(original.gaps);
      expect(guidance).toEqual(original);
    }
  });

  it("retains explicit covered categories inherited from the replaced LE group", async () => {
    const aggregate = entry("recording_services", 38_000, { covers: { componentIds: ["synthetic.recordation"], categories: ["recording_services", "recordation_taxes"], confirmed: true } });
    const quote = entry("recording_services", 35_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["recording_services"], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([aggregate, quote]), projected());
    expect(result.replacements[0].coveredCategories).toEqual(["recording_services", "recordation_taxes"]);
  });

  it("keeps the grouping gap when an explicitly replaced LE group has unconfirmed component coverage", async () => {
    const aggregate = entry("recording_services", 38_000, { covers: { componentIds: ["synthetic.recordation"], categories: ["recording_services"], confirmed: false } });
    const quote = entry("recording_services", 35_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["recording_services"], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([aggregate, quote]), projected());
    expect(result.costs).toEqual([quote]);
    expect(result.ruleLines.map(line => line.componentId)).toEqual(["synthetic.transfer", "synthetic.excise"]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.replacements).toEqual([]);
  });

  it("keeps an unconfirmed provider selection ambiguous rather than choosing its quote", async () => {
    const aggregate = entry("recording_services", 38_000, { covers: { componentIds: ["synthetic.recordation"], categories: ["recording_services"], confirmed: true } });
    const quote = entry("recording_services", 35_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["recording_services"], confirmed: false } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([aggregate, quote]), projected());
    expect(result.costs).toEqual([]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.ruleLines.map(line => line.componentId)).toEqual(["synthetic.transfer", "synthetic.excise"]);
  });

  it("does not select between competing confirmed provider quotes for one LE aggregate", async () => {
    const aggregate = entry("recording_services", 38_000, { covers: { componentIds: ["synthetic.recordation"], categories: ["recording_services"], confirmed: true } });
    const first = entry("recording_services", 35_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["recording_services"], confirmed: true } });
    const second = { ...first, id: crypto.randomUUID(), lowCents: 34_000, highCents: 34_000 };
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([aggregate, first, second]), projected());
    expect(result.costs).toEqual([]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.ruleLines.map(line => line.componentId)).toEqual(["synthetic.transfer", "synthetic.excise"]);
  });

  it.each(["transfer_taxes", "recordation_taxes", "excise_taxes", "recording_services"] as const)("excludes LE %s outside section E without duplicating or suppressing calculated charges", async category => {
    const misplaced = entry(category, 100_000, { sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "B", leItem: category }, covers: { componentIds: ["synthetic.transfer"], categories: [], confirmed: true } });
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const guidance = projected(), result = resolveCostPrecedence(input([misplaced]), guidance);
    expect(result.costs).toEqual([]);
    expect(result.ruleLines).toEqual(guidance.lines);
    expect(result.excludedCosts).toContainEqual({ cost: misplaced, reason: "ambiguous_overlap" });
    expect(result.gaps).toContain("Loan Estimate government-charge placement needs review · Ask your title company");
    expect(result.references).toEqual(guidance.references);
  });

  it.each(["provider_quote", "professional_report"] as const)("an explicitly bound %s tax replaces the actual RULES buyer contribution instead of adding it twice", async kind => {
    const fixture = actualEngineCase();
    const tax = entry("transfer_taxes", 400_000, { sourceRef: { kind, providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: ["PA.state.transfer"], categories: [], confirmed: true } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...fixture.input, costs: [...fixture.input.costs, tax] }, projectRuleCosts(fixture.guidance));
    expect(result.ruleLines).toEqual([]);
    expect(result.costs).toContainEqual(tax);
    expect(result.references[0].buyerCents).toBe(400_000);
    const { estimateCashToClose } = await import("../../lib/cash-to-close/estimate");
    expect(estimateCashToClose({ ...fixture.input, costs: [...fixture.input.costs, tax] }, fixture.guidance).subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
  });

  it("a household tax claim cannot override or double-count actual RULES buyer costs", async () => {
    const fixture = actualEngineCase();
    const tax = entry("transfer_taxes", 400_000, { sourceRef: { kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: ["PA.state.transfer"], categories: ["transfer_taxes"], confirmed: true } });
    const { estimateCashToClose } = await import("../../lib/cash-to-close/estimate");
    const result = estimateCashToClose({ ...fixture.input, costs: [...fixture.input.costs, tax] }, fixture.guidance);
    expect(result.complete).toBe(false);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.costs).not.toContainEqual(tax);
    expect(result.ruleLines).toHaveLength(1);
  });

  it.each(["absent component", "unrelated category"])("an LE tax aggregate with %s cannot claim a replacement without a real RULES target", async fault => {
    const fixture = actualEngineCase();
    const tax = entry("transfer_taxes", 400_000, { covers: { componentIds: fault === "absent component" ? ["PA.local.missing"] : [], categories: fault === "unrelated category" ? ["recording_services"] : [], confirmed: true } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...fixture.input, costs: [...fixture.input.costs, tax] }, projectRuleCosts(fixture.guidance));
    expect(result.costs).not.toContainEqual(tax);
    expect(result.ruleLines).toHaveLength(1);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.replacements).toEqual([]);
  });

  it("supports an exact current tax rule binding without requiring invented component coverage", async () => {
    const fixture = actualEngineCase();
    const tax = entry("transfer_taxes", 400_000, { sourceRef: { kind: "professional_report", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null }, ruleBinding: { ruleId: "PA.state.tax", version: 1 } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([tax]), projectRuleCosts(fixture.guidance));
    expect(result.costs).toEqual([tax]);
    expect(result.ruleLines).toEqual([]);
    expect(result.gaps).not.toContain("Loan Estimate grouping: Not on file · Ask your title company");
  });

  it("a trusted attorney service grouping excludes the separately entered survey instead of adding it twice", async () => {
    const fixture = actualEngineCase();
    const attorney = entry("attorney_services", 150_000, { sourceRef: { kind: "provider_quote", providerRole: "attorney", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["survey"], confirmed: true } });
    const survey = entry("survey", 40_000, { sourceRef: { kind: "professional_report", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...fixture.input, costs: [...fixture.input.costs, attorney, survey] }, projectRuleCosts(fixture.guidance));
    expect(result.costs).toContainEqual(attorney);
    expect(result.costs).not.toContainEqual(survey);
    expect(result.trustedCoveredCategories).toContainEqual({ category: "survey", costIds: [attorney.id] });
  });

  it("household covers cannot grant trusted coverage of any category", async () => {
    const fixture = actualEngineCase();
    const household = entry("settlement_services", 100_000, { sourceRef: { kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: [...nonTaxCostCategoryKeys], confirmed: true } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([household]), projectRuleCosts(fixture.guidance));
    expect(result.trustedCoveredCategories).toEqual([]);
    expect(result.costs).not.toContainEqual(household);
    expect(result.gaps.length).toBeGreaterThan(0);
  });

  it.each(["needs confirmation", "unknown date", "unknown timing", "untrusted provider role"])("an ordinary grouping with %s cannot suppress a separately known cost or satisfy coverage", async fault => {
    const fixture = actualEngineCase();
    const grouping = entry("attorney_services", 150_000, { needsConfirmation: fault === "needs confirmation", timing: fault === "unknown timing" ? "unknown" : "settlement",
      sourceRef: { kind: "provider_quote", providerRole: fault === "untrusted provider role" ? "agent" : "attorney", sourceDate: fault === "unknown date" ? null : "2026-11-27", leSection: null, leItem: null }, covers: { componentIds: [], categories: ["survey"], confirmed: true } });
    const survey = entry("survey", 40_000, { sourceRef: { kind: "professional_report", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([grouping, survey]), projectRuleCosts(fixture.guidance));
    expect(result.costs).toEqual([survey]);
    expect(result.trustedCoveredCategories).toEqual([]);
    expect(result.replacements).toEqual([]);
  });

  it("an explicit zero LE tax value retains the real RULES share and negative difference as references", async () => {
    const fixture = actualEngineCase();
    const zero = entry("transfer_taxes", 0, { covers: { componentIds: ["PA.state.transfer"], categories: [], confirmed: true } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence(input([zero]), projectRuleCosts(fixture.guidance));
    expect(result.costs).toEqual([zero]);
    expect(result.ruleLines).toEqual([]);
    expect(result.references[0].buyerCents).toBe(400_000);
    expect(result.replacements[0]).toMatchObject({ calculatedBuyerShare: { lowCents: 400_000, highCents: 400_000 }, difference: { lowCents: -400_000, highCents: -400_000 } });
  });

  it("unspecified LE government coverage excludes potentially duplicated entered government charges", async () => {
    const fixture = actualEngineCase();
    const aggregate = entry("transfer_taxes", 300_000);
    const recording = entry("recording_services", 20_000, { sourceRef: { kind: "provider_quote", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...fixture.input, costs: [...fixture.input.costs, aggregate, recording] }, projectRuleCosts(fixture.guidance));
    expect(result.costs).toContainEqual(aggregate);
    expect(result.costs).not.toContainEqual(recording);
    expect(result.ruleLines).toEqual([]);
    expect(result.gaps).toContain("Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.trustedCoveredCategories).toEqual([]);
  });

  it.each([false, true])("bundle inclusions follow the actual lender/search answers (%s), not a blanket assumption", async included => {
    const fixture = actualEngineCase();
    const sourceRef = { kind: "provider_quote" as const, providerRole: "title" as const, sourceDate: "2026-11-27", leSection: null, leItem: null };
    const bundle = entry("title_bundle", 150_000, { sourceRef });
    const lender = entry("lender_title_policy", 50_000, { sourceRef });
    const search = entry("title_search", 20_000, { sourceRef });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const result = resolveCostPrecedence({ ...fixture.input, costs: [...fixture.input.costs, bundle, lender, search], titleLayout: "quote", titleCoverage: { policies: included ? "both" : "owner", search: included ? "yes" : "no", settlement: "no", addOns: "no" } }, projectRuleCosts(fixture.guidance));
    expect(result.costs).toEqual(included ? [...fixture.input.costs, bundle] : [...fixture.input.costs, bundle, lender, search]);
    expect(result.trustedCoveredCategories.map(row => row.category).sort()).toEqual(included ? ["lender_title_policy", "owner_title_policy", "title_search"] : ["owner_title_policy"]);
  });

  it.each(["missing item", "missing date", "unknown timing", "needs confirmation"])("an LE replacement with %s cannot suppress a usable RULES contribution", async fault => {
    const fixture = actualEngineCase();
    const invalid = entry("transfer_taxes", 300_000, { needsConfirmation: fault === "needs confirmation", timing: fault === "unknown timing" ? "unknown" : "settlement", sourceRef: { kind: "loan_estimate", sourceDate: fault === "missing date" ? null : "2026-11-27", leSection: "E", leItem: fault === "missing item" ? null : "Transfer taxes" } });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const { resolveCostPrecedence } = await import("../../lib/cash-to-close/loan-estimate");
    const guidance = projectRuleCosts(fixture.guidance), result = resolveCostPrecedence(input([invalid]), guidance);
    expect(result.ruleLines).toEqual(guidance.lines);
    expect(result.replacements).toEqual([]);
    expect(result.trustedCoveredCategories).toEqual([]);
  });

});
