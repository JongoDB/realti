import { describe, expect, it } from "vitest";
import { createRuleEngine } from "@/lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema } from "@/lib/state-rules/model";
import { nonTaxCostCategoryKeys } from "@/lib/cash-to-close/categories";
import type { EstimateInput, GuidanceInput } from "@/lib/cash-to-close/model";
import { citation, confirmed, rule, taxPack } from "../fixtures/state-packs/builders";

const sourceRef = (providerRole?: "title" | "lender" | "inspector") => ({
  kind: "professional_report" as const, sourceDate: "2026-11-27", leSection: null, leItem: null,
  ...(providerRole ? { providerRole } : {}),
});
function workedCase(): { input: EstimateInput; guidance: GuidanceInput } {
  // Fictional rates and cited zero rows are arithmetic fixtures, never PA guidance.
  const pack = statePackSchema.parse(taxPack());
  const effect = pack.rules[0].effect;
  if (effect.kind !== "tax") throw new Error("Expected synthetic tax");
  effect.formula = { kind: "rate", numerator: 2, denominator: 100 };
  for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }]) {
    for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const knownStateTransfer = !Object.hasOwn(scope, "countyFips") && taxKind === "transfer";
      pack.coverage.taxes.push({ scope, taxKind, componentIds: knownStateTransfer ? ["PA.state.transfer"] : [],
        zero: !knownStateTransfer, citations: [citation], reason: "Synthetic known coverage only" });
    }
  }
  const checked = statePackSchema.parse(pack);
  const evaluation = createRuleEngine(checked, checked.rules.map(rule => ({
    ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const,
  }))).evaluateRules({
    "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42003", "census"),
    "home.placeStatus": confirmed("not_in_place", "census"), "household.firstTimeBuyer": confirmed(false),
    "money.consideration": confirmed(40_000_000, "professional_confirmed"),
    "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }),
  }, "2026-11-27");
  expect(evaluation.taxes).toMatchObject({ buyerCents: 400_000, gaps: [], conflicts: [] });
  const input: EstimateInput = {
    calculatedAt: "2026-11-27T12:00:00.000Z",
    price: { kind: "entered", amountCents: 40_000_000, sourceRef: { ...sourceRef(), kind: "household" }, basisHash: "a".repeat(64) },
    financing: "conventional", downPayment: { mode: "bps", value: 2000 },
    costs: [
      { id: "00000000-0000-4000-8000-000000000001", category: "settlement_services", label: "Synthetic settlement fee",
        lowCents: 100_000, highCents: 100_000, timing: "settlement", sourceRef: sourceRef("title"), basisHash: "a".repeat(64) },
      { id: "00000000-0000-4000-8000-000000000002", category: "inspections", label: "Synthetic paid inspection",
        lowCents: 50_000, highCents: 50_000, timing: "already_paid", sourceRef: sourceRef("inspector"), basisHash: "a".repeat(64) },
    ],
    notApplicable: nonTaxCostCategoryKeys.filter(key => key !== "settlement_services" && key !== "inspections"),
    deposits: [], credits: [], noDeposits: true, noCredits: true, noAdditionalCosts: true,
  };
  return { input, guidance: { evaluation, packs: [checked], monetaryGuidanceAllowed: true, payerMap: null } };
}

function paidFeeCase(withConfirmation = true, creditedAtClosing: "yes" | "no" | "conditional" | "unknown" = "yes") {
  // Synthetic NC descriptor proves consumption of a declared fee, not NC law.
  const raw = taxPack("NC");
  raw.facts = raw.facts.filter(fact => !String(fact.key).startsWith("taxAttestations."));
  raw.facts.push({ key: "money.fixtureDueFee", type: "money", label: "Synthetic agreed fee", min: 0, max: 1_000_000, askRole: "title" });
  raw.rules = [rule("NC.fixture.paidfee", { kind: "fee", amount: { fact: "money.fixtureDueFee" }, recipient: "seller",
    refundable: "conditional", creditedAtClosing, paymentPeriodRuleId: null }, { phase: "closing", topic: "funding", askRole: "title" })];
  for (const scope of [{ state: "NC" }, { state: "NC", countyFips: "37119" }]) {
    for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      raw.coverage.taxes.push({ scope, taxKind, componentIds: [], zero: true, citations: [citation], reason: "Synthetic zero only" });
    }
  }
  const pack = statePackSchema.parse(raw);
  const evaluation = createRuleEngine(pack, pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version,
    contentHash: ruleContentHash(rule), result: "pass" as const }))).evaluateRules({
    "home.state": confirmed("NC", "census"), "home.countyFips": confirmed("37119", "census"),
    "home.placeStatus": confirmed("not_in_place", "census"), "money.fixtureDueFee": confirmed(100_000, "professional_confirmed"),
  }, "2026-11-27");
  const { input } = workedCase();
  const fee: EstimateInput["costs"][number] = { id: "00000000-0000-4000-8000-000000000005", category: "other_settlement_costs",
    label: "Synthetic paid fee", lowCents: 100_000, highCents: 100_000, timing: "already_paid", sourceRef: sourceRef("title"),
    basisHash: "a".repeat(64), ruleBinding: { ruleId: "NC.fixture.paidfee", version: 1 },
    ...(withConfirmation ? { creditConfirmation: { role: "title" as const, confirmedOn: "2026-11-27", notAlreadyIncluded: true as const } } : {}) };
  return { input: { ...input, financing: "cash" as const, downPayment: null, costs: [fee], noDeposits: false,
    notApplicable: nonTaxCostCategoryKeys.filter(key => key !== "other_settlement_costs") },
    guidance: { evaluation, packs: [pack], monetaryGuidanceAllowed: true, payerMap: null } satisfies GuidanceInput };
}

describe("docs/specs/cash-to-close.md — RLT-48 PR1 estimator", () => {
  it("Missing local coverage keeps known buyer costs a subtotal.", async () => {
    // Explicit synthetic calculation evidence; no fixture is imported or confirmed.
    const pack = statePackSchema.parse(taxPack());
    const evaluation = createRuleEngine(pack, pack.rules.map(rule => ({
      ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const,
    }))).evaluateRules({
      "home.state": confirmed("PA", "census"),
      "home.countyFips": confirmed("42003", "census"),
      "money.consideration": confirmed(40_000_000, "professional_confirmed"),
      "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }),
    }, "2026-11-27");
    expect(evaluation.taxes?.lines[0]).toMatchObject({ buyerCents: 200_000, allocationBasis: "customary" });
    expect(evaluation.taxes?.gaps).toContain("Local rule not on file: ask your title company.");

    // Import inside the named test preserves a collected, correctly named RED.
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const result = estimateCashToClose({
      calculatedAt: "2026-11-27T12:00:00.000Z",
      price: { kind: "entered", amountCents: 40_000_000,
        sourceRef: { kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null },
        basisHash: "a".repeat(64) },
      financing: "conventional", downPayment: { mode: "bps", value: 2000 },
      costs: [], notApplicable: [], deposits: [], credits: [],
      noDeposits: true, noCredits: true, noAdditionalCosts: false,
    }, { evaluation, packs: [pack], monetaryGuidanceAllowed: true, payerMap: null });

    expect(result.label).toBe("Known costs subtotal");
    expect(result.complete).toBe(false);
    expect(result.subtotal).toEqual({ lowCents: 8_200_000, highCents: 8_200_000 });
    expect(result.gaps).toContain("Local rule not on file: ask your title company.");
    expect(result.ruleReferences[0]).toMatchObject({
      componentId: "PA.state.transfer", buyerCents: 200_000, allocationBasis: "customary",
      citations: [citation],
    });
    expect(result.label).not.toBe("Estimated cash to close");
    expect(Object.keys(result.customaryPayers)).toHaveLength(25);
    for (const payer of Object.values(result.customaryPayers)) expect(payer).toEqual({ rules: [], gap: "Customary payer: Not on file · Ask your title company" });
  });
  it("Settlement funds exclude paid costs and duplicate credits.", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const gross = estimateCashToClose(input, guidance);
    expect(gross.complete).toBe(true);
    expect(gross.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(gross.reportedAlreadyPaid).toEqual({ lowCents: 50_000, highCents: 50_000 });
    const reconciled: EstimateInput = { ...input, noDeposits: false, noCredits: false,
      deposits: [{ id: "00000000-0000-4000-8000-000000000003", kind: "deposit", amountCents: 1_000_000,
        sourceRef: sourceRef("title"), basisHash: "a".repeat(64),
        confirmation: { role: "title", confirmedOn: "2026-11-27", notAlreadyIncluded: true } }],
      credits: [{ id: "00000000-0000-4000-8000-000000000004", kind: "lender", amountCents: 200_000,
        sourceRef: sourceRef("lender"), basisHash: "a".repeat(64),
        confirmation: { role: "lender", confirmedOn: "2026-11-27", notAlreadyIncluded: true } }],
    };
    const result = estimateCashToClose(reconciled, guidance);
    expect(result.label).toBe("Estimated cash to close");
    expect(result.complete).toBe(true);
    expect(result.settlementFunds).toEqual({ lowCents: 7_300_000, highCents: 7_300_000 });
    expect(result.reportedAlreadyPaid).toEqual({ lowCents: 50_000, highCents: 50_000 });
    expect(() => estimateCashToClose({ ...reconciled, credits: [...reconciled.credits, reconciled.credits[0]] }, guidance))
      .toThrow("Invalid cash-to-close input");
  });

  it("keeps confirmed credits separate until every expected line is classified", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, notApplicable: input.notApplicable.filter(key => key !== "survey"),
      noCredits: false, credits: [{ id: "00000000-0000-4000-8000-000000000004", kind: "lender", amountCents: 200_000,
        sourceRef: sourceRef("lender"), basisHash: "a".repeat(64),
        confirmation: { role: "lender", confirmedOn: "2026-11-27", notAlreadyIncluded: true } }] }, guidance);
    expect(result.label).toBe("Known costs subtotal");
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.settlementFunds).toBeNull();
    expect(result.confirmedDeductions).toEqual({ depositCents: 0, creditCents: 200_000 });
    expect(result.gaps).toContain("survey: Not on file");
  });

  it("sums provider range endpoints and never substitutes an average or buffer", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    input.costs[0].highCents = 150_000;
    const result = estimateCashToClose(input, guidance);
    expect(result.complete).toBe(true);
    expect(result.settlementFunds).toEqual({ lowCents: 8_500_000, highCents: 8_550_000 });
  });

  it("unconfirmed or incorrectly confirmed contributions never reduce settlement funds", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const credit: EstimateInput["credits"][number] = { id: "00000000-0000-4000-8000-000000000004", kind: "lender", amountCents: 200_000,
      sourceRef: sourceRef("lender"), basisHash: "a".repeat(64) };
    for (const unconfirmed of [credit, { ...credit, confirmation: { role: "title" as const, confirmedOn: "2026-11-27", notAlreadyIncluded: true as const } }]) {
      const result = estimateCashToClose({ ...input, noCredits: false, credits: [unconfirmed] }, guidance);
      expect(result.complete).toBe(false);
      expect(result.settlementFunds).toBeNull();
      expect(result.confirmedDeductions.creditCents).toBe(0);
      expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    }
  });

  it("a negative result retains signed arithmetic and asks for review without promising a refund", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, noDeposits: false, deposits: [{ id: "00000000-0000-4000-8000-000000000003",
      kind: "deposit", amountCents: 8_600_000, sourceRef: sourceRef("title"), basisHash: "a".repeat(64),
      confirmation: { role: "title", confirmedOn: "2026-11-27", notAlreadyIncluded: true } }] }, guidance);
    expect(result.complete).toBe(false);
    expect(result.label).toBe("Calculation needs review");
    expect(result.settlementFunds).toEqual({ lowCents: -100_000, highCents: -100_000 });
    expect(result.reviewMessage).toBe("Calculation needs review · Ask your lender or title company");
    expect(JSON.stringify(result)).not.toMatch(/refund due|will be refunded/i);
  });

  it("cash uses full price once, removes borrowing-only charges, and preserves other known costs", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, financing: "cash", costs: [...input.costs,
      { ...input.costs[0], id: "00000000-0000-4000-8000-000000000009", category: "loan_origination", lowCents: 200_000, highCents: 200_000 }],
    }, guidance);
    expect(result.complete).toBe(true);
    expect(result.settlementFunds).toEqual({ lowCents: 40_500_000, highCents: 40_500_000 });
  });

  it("rounds BPS half up and does not copy planning price into the independently confirmed tax base", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, price: { ...input.price!, amountCents: 5 }, downPayment: { mode: "bps", value: 1000 } }, guidance);
    expect(result.settlementFunds).toEqual({ lowCents: 500_001, highCents: 500_001 });
    expect(result.ruleReferences[0].buyerCents).toBe(400_000);
    const zero = estimateCashToClose({ ...input, price: { ...input.price!, amountCents: 0 } }, guidance);
    expect(zero.complete).toBe(true);
    expect(zero.settlementFunds).toEqual({ lowCents: 500_000, highCents: 500_000 });
    expect(() => estimateCashToClose({ ...input, downPayment: { mode: "cents", value: 40_000_001 } }, guidance))
      .toThrow("Down payment exceeds the confirmed price");
  });

  it("unknown or changed funding never means a zero down payment or a historical current estimate", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    for (const unknown of [{ ...input, financing: null }, { ...input, downPayment: null },
      { ...input, price: null }, { ...input, price: { ...input.price!, needsConfirmation: true } }]) {
      const result = estimateCashToClose(unknown, guidance);
      expect(result.complete).toBe(false);
      expect(result.subtotal).toEqual({ lowCents: 500_000, highCents: 500_000 });
      expect(result.settlementFunds).toBeNull();
      expect(result.gaps).toContain("Down payment or purchase funds not included");
    }
  });

  it("nothing safely summable produces no numeric subtotal; unknown timing and source dates remain explicit", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const empty = estimateCashToClose({ ...input, price: null, costs: [] }, { ...guidance, evaluation: null, monetaryGuidanceAllowed: false });
    expect(empty.subtotal).toBeNull();
    expect(empty.settlementFunds).toBeNull();
    const unknown = estimateCashToClose({ ...input, costs: [{ ...input.costs[0], timing: "unknown",
      sourceRef: { ...input.costs[0].sourceRef, sourceDate: null } }, input.costs[1]] }, guidance);
    expect(unknown.subtotal).toEqual({ lowCents: 8_400_000, highCents: 8_400_000 });
    expect(unknown.unknownTiming).toHaveLength(1);
    expect(unknown.complete).toBe(false);
    expect(unknown.gaps).toEqual(expect.arrayContaining([
      "Synthetic settlement fee: As-of date: Not on file", "Synthetic settlement fee: Payment timing: Not on file",
    ]));
  });

  it("net quotes never deduct an identified included credit a second time", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const creditId = "00000000-0000-4000-8000-000000000004";
    const result = estimateCashToClose({ ...input, costs: [{ ...input.costs[0], includedCreditIds: [creditId] }, input.costs[1]],
      noCredits: false, credits: [{ id: creditId, kind: "lender", amountCents: 200_000,
        sourceRef: sourceRef("lender"), basisHash: "a".repeat(64),
        confirmation: { role: "lender", confirmedOn: "2026-11-27", notAlreadyIncluded: true } }] }, guidance);
    expect(result.complete).toBe(false);
    expect(result.confirmedDeductions.creditCents).toBe(0);
    expect(result.gaps).toContain("Credit is already included in another entered figure");
  });

  it("retains unrelated guidance and replacement reference metadata without treating guidance as a numeric veto", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose(input, guidance);
    expect(result.complete).toBe(true);
    expect(result.guidanceGaps.length).toBeGreaterThan(0);
    expect(result.displayTotals).toEqual([]);
    expect(result.excludedCosts).toEqual([]);
    expect(result.replacements).toEqual([]);
    expect(result.customaryPayers.inspections).toMatchObject({ rules: [], gap: "Customary payer: Not on file · Ask your title company" });
  });

  it("a professionally confirmed paid pack fee credits price once rather than becoming a settlement charge", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = paidFeeCase();
    const result = estimateCashToClose(input, guidance);
    expect(result.complete).toBe(true);
    expect(result.subtotal).toEqual({ lowCents: 40_000_000, highCents: 40_000_000 });
    expect(result.settlementFunds).toEqual({ lowCents: 39_900_000, highCents: 39_900_000 });
    expect(result.confirmedDeductions.depositCents).toBe(100_000);
    expect(result.reportedAlreadyPaid).toEqual({ lowCents: 100_000, highCents: 100_000 });
    expect(result.ruleReferences[0].fee).toMatchObject({ recipient: "seller", refundable: "conditional", creditedAtClosing: "yes" });
  });

  it("a fee flag or recipient alone never deducts an unconfirmed or conditional price credit", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    for (const values of [paidFeeCase(false), paidFeeCase(true, "conditional"), paidFeeCase(true, "unknown")]) {
      const result = estimateCashToClose(values.input, values.guidance);
      expect(result.complete).toBe(false);
      expect(result.confirmedDeductions.depositCents).toBe(0);
      expect(result.settlementFunds).toBeNull();
      expect(result.subtotal).toEqual({ lowCents: 40_000_000, highCents: 40_000_000 });
    }
  });

  it("every result retains the estimate and AI notices, including cash and an empty subtotal", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    for (const financing of ["cash", "conventional", null] as const) {
      const result = estimateCashToClose({ ...input, financing }, guidance);
      expect(result.estimateNotice).toBe("Estimate, not a Loan Estimate");
      expect(result.notice).toBe("AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.");
      if (financing === "cash") expect(result.help).toBe("Ask your title company or attorney for your settlement statement");
      else expect(result.help).toContain("Loan Estimate and Closing Disclosure");
    }
  });

  it("checked sums reject an otherwise usable RULES contribution whose addition exceeds safe cents", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const pack = structuredClone(guidance.packs[0]);
    const effect = pack.rules[0].effect;
    if (effect.kind !== "tax") throw new Error("Expected synthetic tax");
    effect.formula = { kind: "fixed", cents: Number.MAX_SAFE_INTEGER };
    effect.customarySplit = { buyerNumerator: 1, sellerNumerator: 0, denominator: 1, remainderTo: "seller" };
    const checked = statePackSchema.parse(pack);
    const evaluation = createRuleEngine(checked, checked.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version,
      contentHash: ruleContentHash(rule), result: "pass" as const }))).evaluateRules({
      "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42003", "census"),
      "home.placeStatus": confirmed("not_in_place", "census"), "household.firstTimeBuyer": confirmed(false),
      "money.consideration": confirmed(40_000_000, "professional_confirmed"),
      "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }),
    }, "2026-11-27");
    expect(evaluation.taxes?.lines[0].buyerCents).toBe(Number.MAX_SAFE_INTEGER);
    const result = estimateCashToClose(input, { ...guidance, evaluation, packs: [checked] });
    expect(result.complete).toBe(false);
    expect(result.subtotal).toBeNull();
    expect(result.gaps).toContain("Settlement costs exceed the supported range · Ask your title company");
  });

  it("a known exclusive title bundle accounts for included services without invented child charges", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const grouped = ["title_bundle", "owner_title_policy", "lender_title_policy", "title_search", "title_add_ons", "settlement_services"];
    const result = estimateCashToClose({ ...input, titleLayout: "quote",
      titleCoverage: { policies: "both", search: "yes", settlement: "yes", addOns: "yes" },
      costs: [{ ...input.costs[0], category: "title_bundle", label: "Synthetic combined title quote", lowCents: 120_000, highCents: 120_000,
        sourceRef: { ...sourceRef("title"), kind: "provider_quote" } }, input.costs[1]],
      notApplicable: nonTaxCostCategoryKeys.filter(key => !grouped.includes(key) && key !== "inspections"),
    }, guidance);
    expect(result.complete).toBe(true);
    expect(result.settlementFunds).toEqual({ lowCents: 8_520_000, highCents: 8_520_000 });
    expect(result.costs.filter(cost => cost.category === "title_bundle")).toHaveLength(1);
  });

  it("a tax entered in the wrong LE section cannot double a calculated buyer contribution", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, costs: [...input.costs, {
      id: "00000000-0000-4000-8000-000000000008", category: "transfer_taxes", label: "Synthetic misclassified LE tax",
      lowCents: 100_000, highCents: 100_000, timing: "settlement", basisHash: "a".repeat(64),
      sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: "B", leItem: "Transfer Taxes" },
    }] }, guidance);
    expect(result.complete).toBe(false);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.excludedCosts).toHaveLength(1);
  });

  it("a Loan Estimate payment without its section and item remains an unresolved source", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, noCredits: false, credits: [{
      id: "00000000-0000-4000-8000-000000000004", kind: "lender", amountCents: 100_000, basisHash: "a".repeat(64),
      sourceRef: { kind: "loan_estimate", sourceDate: "2026-11-27", leSection: null, leItem: null },
      confirmation: { role: "lender", confirmedOn: "2026-11-27", notAlreadyIncluded: true },
    }] }, guidance);
    expect(result.complete).toBe(false);
    expect(result.confirmedDeductions.creditCents).toBe(0);
    expect(result.settlementFunds).toBeNull();
  });

  it("a missing provider role remains explicit rather than silently making the estimate complete", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, costs: [{ ...input.costs[0], sourceRef: sourceRef() }, input.costs[1]] }, guidance);
    expect(result.complete).toBe(false);
    expect(result.settlementFunds).toBeNull();
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.gaps).toContain("Synthetic settlement fee: Provider role: Not on file");
  });

  it("cash does not require stale loan-only figures to be reconfirmed", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, financing: "cash", costs: [...input.costs, {
      ...input.costs[0], id: "00000000-0000-4000-8000-000000000009", category: "lender_title_policy", needsConfirmation: true,
      sourceRef: { kind: "provider_quote", sourceDate: null, leSection: null, leItem: null }, timing: "unknown",
    }] }, guidance);
    expect(result.complete).toBe(true);
    expect(result.settlementFunds).toEqual({ lowCents: 40_500_000, highCents: 40_500_000 });
    expect(result.excludedCosts).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "not_applicable" })]));
  });

});


describe("docs/specs/cash-to-close.md — independent money review regressions", () => {
  it("an explicitly bound reported tax replaces tax guidance without asking for a fee allocation", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const tax: EstimateInput["costs"][number] = { id: "00000000-0000-4000-8000-000000000006", category: "transfer_taxes",
      label: "Synthetic confirmed tax", lowCents: 400_000, highCents: 400_000, timing: "settlement", sourceRef: sourceRef("title"),
      basisHash: "a".repeat(64), ruleBinding: { ruleId: "PA.state.tax", version: 1 } };
    const result = estimateCashToClose({ ...input, costs: [...input.costs, tax] }, guidance);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.complete).toBe(true);
    expect(result.gaps).toEqual([]);
    expect(result.ruleLines).toEqual([]);
    expect(result.confirmedDeductions).toEqual({ depositCents: 0, creditCents: 0 });
  });

  it("an otherwise safe RULES contribution overflowing the settlement sum becomes an unsummed gap", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const pack = structuredClone(guidance.packs[0]);
    const effect = pack.rules[0].effect;
    if (effect.kind !== "tax") throw new Error("Synthetic tax required");
    effect.formula = { kind: "rate", numerator: 1, denominator: 1 };
    effect.customarySplit = { buyerNumerator: 1, sellerNumerator: 0, denominator: 1, remainderTo: "buyer" };
    const checked = statePackSchema.parse(pack);
    const evaluation = createRuleEngine(checked, checked.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version,
      contentHash: ruleContentHash(rule), result: "pass" as const }))).evaluateRules({
      "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42003", "census"),
      "home.placeStatus": confirmed("not_in_place", "census"), "household.firstTimeBuyer": confirmed(false),
      "money.consideration": confirmed(Number.MAX_SAFE_INTEGER - 1000, "professional_confirmed"),
      "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }),
    }, "2026-11-27");
    expect(evaluation.taxes).toMatchObject({ buyerCents: Number.MAX_SAFE_INTEGER - 1000, gaps: [], conflicts: [] });
    const result = estimateCashToClose(input, { ...guidance, packs: [checked], evaluation });
    expect(result.complete).toBe(false);
    expect(result.subtotal).toBeNull();
    expect(result.settlementFunds).toBeNull();
    expect(result.gaps).toContain("Settlement costs exceed the supported range · Ask your title company");
  });

  it("a priced category contradicting Not applicable remains a conflict", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const result = estimateCashToClose({ ...input, notApplicable: [...input.notApplicable, "settlement_services"] }, guidance);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    expect(result.complete).toBe(false);
    expect(result.settlementFunds).toBeNull();
    expect(result.gaps).toContain("settlement_services: Confirm Not applicable and the entered cost");
  });

  it("household covers cannot turn unpriced categories into complete guidance", async () => {
    const { estimateCashToClose } = await import("@/lib/cash-to-close/estimate");
    const { input, guidance } = workedCase();
    const cost = { ...input.costs[0], sourceRef: { ...input.costs[0].sourceRef, kind: "household" as const },
      covers: { componentIds: [], categories: [...nonTaxCostCategoryKeys], confirmed: true } };
    const result = estimateCashToClose({ ...input, costs: [cost], notApplicable: [] }, guidance);
    expect(result.subtotal).toEqual({ lowCents: 8_400_000, highCents: 8_400_000 });
    expect(result.complete).toBe(false);
    expect(result.settlementFunds).toBeNull();
    expect(result.includedIn).toEqual([]);
    expect(result.gaps).toContain("survey: Not on file");
  });
});
