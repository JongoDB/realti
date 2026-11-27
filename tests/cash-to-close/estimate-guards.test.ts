import { describe, expect, it } from "vitest";
import { estimateCashToClose } from "../../lib/cash-to-close/estimate";
import { nonTaxCostCategoryKeys } from "../../lib/cash-to-close/categories";
import type { CostEntry, CreditEntry, DepositEntry, EstimateInput, GuidanceInput } from "../../lib/cash-to-close/model";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import { citation, confirmed, rule, taxPack } from "../fixtures/state-packs/builders";

const on = "2026-11-27";
const hash = "a".repeat(64);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source = () => ({ kind: "professional_report" as const, sourceDate: on, leSection: null, leItem: null, providerRole: "title" as const });
const confirmation = () => ({ role: "title" as const, confirmedOn: on, notAlreadyIncluded: true as const });
const credit = (): CreditEntry => ({ id: uuid(2), amountCents: 200_000, kind: "settlement", sourceRef: source(), basisHash: hash, confirmation: confirmation() });
const deposit = (): DepositEntry => ({ id: uuid(3), amountCents: 1_000_000, kind: "deposit", sourceRef: source(), basisHash: hash, confirmation: confirmation() });

function fixture(fee = false): { input: EstimateInput; guidance: GuidanceInput } {
  // These are synthetic arithmetic descriptors with in-memory checks only.
  // No pack is imported and no public source is assigned confirmation authority.
  const raw = taxPack(fee ? "NC" : "PA");
  if (fee) {
    raw.facts = raw.facts.filter(fact => !String(fact.key).startsWith("taxAttestations."));
    raw.rules = [rule("NC.synthetic.fee", { kind: "fee", amount: { fixedCents: 100_000 }, recipient: "seller", refundable: "conditional", creditedAtClosing: "yes", paymentPeriodRuleId: null }, { phase: "closing", topic: "funding", askRole: "title" })];
  } else {
    const tax = raw.rules[0].effect as { formula: unknown };
    tax.formula = { kind: "rate", numerator: 2, denominator: 100 };
  }
  for (const scope of [{ state: fee ? "NC" : "PA" }, { state: fee ? "NC" : "PA", countyFips: fee ? "37119" : "42003" }]) {
    for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const taxed = !fee && !Object.hasOwn(scope, "countyFips") && taxKind === "transfer";
      raw.coverage.taxes.push({ scope, taxKind, componentIds: taxed ? ["PA.state.transfer"] : [], zero: !taxed, citations: [citation], reason: "Synthetic complete coverage, not law" });
    }
  }
  const pack = statePackSchema.parse(raw);
  const evaluation = createRuleEngine(pack, pack.rules.map(entry => ({ ruleId: entry.ruleId, version: entry.version, contentHash: ruleContentHash(entry), result: "pass" as const }))).evaluateRules({
    "home.state": confirmed(fee ? "NC" : "PA", "census"), "home.countyFips": confirmed(fee ? "37119" : "42003", "census"),
    "home.placeStatus": confirmed("not_in_place", "census"), "household.firstTimeBuyer": confirmed(false),
    "money.consideration": confirmed(40_000_000, "professional_confirmed"), "events.closing": confirmed({ on, at: null, zone: null }),
  }, on);
  expect(evaluation.taxes).toMatchObject({ buyerCents: fee ? 0 : 400_000, gaps: [], conflicts: [] });
  const cost: CostEntry = { id: uuid(1), category: fee ? "other_settlement_costs" : "settlement_services", label: fee ? "Synthetic paid fee" : "Synthetic settlement", lowCents: 100_000, highCents: 100_000,
    timing: fee ? "already_paid" : "settlement", sourceRef: source(), basisHash: hash,
    ...(fee ? { ruleBinding: { ruleId: "NC.synthetic.fee", version: 1 }, creditConfirmation: confirmation() } : {}) };
  const input: EstimateInput = { calculatedAt: "2026-11-27T12:00:00.000Z", price: { kind: "entered", amountCents: 40_000_000, sourceRef: { ...source(), kind: "household" }, basisHash: hash },
    financing: fee ? "cash" : "conventional", downPayment: fee ? null : { mode: "bps", value: 2000 }, costs: [cost], notApplicable: nonTaxCostCategoryKeys.filter(key => key !== cost.category),
    deposits: [], credits: [], noDeposits: !fee, noCredits: true, noAdditionalCosts: true };
  const guidance: GuidanceInput = { evaluation, packs: [pack], monetaryGuidanceAllowed: true, payerMap: null };
  const healthy = estimateCashToClose(input, guidance);
  expect(healthy.complete).toBe(true);
  expect(healthy.gaps).toEqual([]);
  expect(healthy.settlementFunds).toEqual(fee ? { lowCents: 39_900_000, highCents: 39_900_000 } : { lowCents: 8_500_000, highCents: 8_500_000 });
  return { input, guidance };
}
function incomplete(result: ReturnType<typeof estimateCashToClose>, gap: string) {
  expect(result.complete).toBe(false);
  expect(result.label).toBe("Known costs subtotal");
  expect(result.settlementFunds).toBeNull();
  expect(result.gaps).toContain(gap);
}

function titleFixture() {
  const values = fixture();
  values.input.costs.push({ id: uuid(4), category: "title_bundle", label: "Synthetic bundle", lowCents: 150_000, highCents: 150_000, timing: "settlement", sourceRef: { ...source(), kind: "provider_quote" }, basisHash: hash });
  values.input.titleLayout = "quote";
  values.input.titleCoverage = { policies: "both", search: "yes", settlement: "no", addOns: "yes" };
  values.input.notApplicable = values.input.notApplicable.filter(key => !["title_bundle", "owner_title_policy", "lender_title_policy", "title_search", "title_add_ons"].includes(key));
  const healthy = estimateCashToClose(values.input, values.guidance);
  expect(healthy.complete).toBe(true);
  expect(healthy.settlementFunds).toEqual({ lowCents: 8_650_000, highCents: 8_650_000 });
  return values;
}

function replacementFixture() {
  const values = fixture();
  values.input.costs.push({ id: uuid(5), category: "transfer_taxes", label: "Synthetic LE aggregate", lowCents: 100_000, highCents: 100_000, timing: "settlement", sourceRef: { ...source(), kind: "loan_estimate", leSection: "E", leItem: "Transfer Taxes" }, basisHash: hash,
    covers: { componentIds: ["PA.state.transfer"], categories: ["recording_services"], confirmed: true } });
  values.input.notApplicable = values.input.notApplicable.filter(key => key !== "recording_services");
  const healthy = estimateCashToClose(values.input, values.guidance);
  expect(healthy.complete).toBe(true);
  expect(healthy.settlementFunds).toEqual({ lowCents: 8_200_000, highCents: 8_200_000 });
  return values;
}

describe("docs/specs/cash-to-close.md — estimator admission and completeness guards", () => {
  it("excludes a cost needing confirmation from the subtotal", () => {
    const { input, guidance } = fixture(); input.costs[0].needsConfirmation = true;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Synthetic settlement: Needs confirmation");
    expect(result.subtotal).toEqual({ lowCents: 8_400_000, highCents: 8_400_000 });
  });
  it.each(["leSection", "leItem"] as const)("does not sum an LE cost missing %s", field => {
    const { input, guidance } = fixture();
    input.costs[0].sourceRef = { ...source(), kind: "loan_estimate", leSection: "C", leItem: "Settlement" };
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
    input.costs[0].sourceRef[field] = null;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Synthetic settlement: Loan Estimate section and item: Not on file");
    expect(result.subtotal).toEqual({ lowCents: 8_400_000, highCents: 8_400_000 });
  });
  it.each(["needsConfirmation", "sourceDate"] as const)("does not deduct a credit with invalid %s", fault => {
    const { input, guidance } = fixture(); input.noCredits = false; input.credits = [credit()];
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 8_300_000, highCents: 8_300_000 });
    if (fault === "needsConfirmation") input.credits[0].needsConfirmation = true;
    else input.credits[0].sourceRef.sourceDate = null;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Credit needs the appropriate professional confirmation of its amount and credit treatment");
    expect(result.confirmedDeductions.creditCents).toBe(0);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
  });
  it.each(["leSection", "leItem", "sourceDate", "role"] as const)("does not deduct a deposit with invalid %s", fault => {
    const { input, guidance } = fixture(); input.noDeposits = false; input.deposits = [deposit()];
    input.deposits[0].sourceRef = { ...source(), kind: "loan_estimate", leSection: "J", leItem: "Deposit" };
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 7_500_000, highCents: 7_500_000 });
    if (fault === "role") input.deposits[0].confirmation!.role = "lender";
    else input.deposits[0].sourceRef[fault] = null;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Deposit needs title company or attorney confirmation of its amount and credit treatment");
    expect(result.confirmedDeductions.depositCents).toBe(0);
  });
  it("does not deduct a deposit already included in an entered net cost", () => {
    const { input, guidance } = fixture(); input.noDeposits = false; input.deposits = [deposit()];
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 7_500_000, highCents: 7_500_000 });
    input.costs[0].includedCreditIds = [input.deposits[0].id];
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Deposit is already included in another entered figure");
    expect(result.confirmedDeductions.depositCents).toBe(0);
  });
  it.each(["exceeds rule fee", "missing date", "range"] as const)("does not price-credit a paid fee with %s", fault => {
    const { input, guidance } = fixture(true);
    const cost = input.costs[0];
    if (fault === "exceeds rule fee") cost.lowCents = cost.highCents = 100_001;
    else if (fault === "missing date") cost.sourceRef.sourceDate = null;
    else cost.lowCents = 90_000;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Confirm the paid fee's amount and price-credit treatment with your title company or attorney");
    expect(result.confirmedDeductions.depositCents).toBe(0);
    expect(result.paidFeePriceCredits).toEqual([]);
    expect(result.subtotal).toEqual({ lowCents: 40_000_000, highCents: 40_000_000 });
    expect(result.ruleReferences.find(reference => reference.kind === "fee")?.fee?.amountCents).toBe(100_000);
  });
  it("flags a signed settlement range straddling zero for review", () => {
    const { input, guidance } = fixture(); input.costs[0].highCents = 300_000;
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 8_500_000, highCents: 8_700_000 });
    input.noDeposits = false; input.deposits = [{ ...deposit(), amountCents: 8_600_000 }];
    const result = estimateCashToClose(input, guidance);
    expect(result.settlementFunds).toEqual({ lowCents: -100_000, highCents: 100_000 });
    expect(result.needsReview).toBe(true); expect(result.complete).toBe(false);
    expect(result.label).toBe("Calculation needs review");
    expect(result.reviewMessage).toBe("Calculation needs review · Ask your lender or title company");
  });
  it("keeps monetary guidance unavailable instead of treating denied taxes as zero", () => {
    const { input, guidance } = fixture(); guidance.monetaryGuidanceAllowed = false;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "State and local taxes and fees: Not on file · Ask your title company");
    expect(result.ruleLines).toEqual([]);
    expect(result.subtotal).toEqual({ lowCents: 8_100_000, highCents: 8_100_000 });
  });
  it.each([
    ["noDeposits", "Deposits: Not on file · Ask your title company"],
    ["noCredits", "Credits: Not on file · Ask your lender or title company"],
    ["noAdditionalCosts", "Other settlement costs: Not on file · Ask your title company"],
  ] as const)("requires an explicit %s answer", (field, gap) => {
    const { input, guidance } = fixture(); input[field] = false;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, gap);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
  });
  it.each(["deposit", "credit"] as const)("does not complete with a contradicting no-%s answer", kind => {
    const { input, guidance } = fixture();
    if (kind === "deposit") { input.deposits = [deposit()]; input.noDeposits = false; }
    else { input.credits = [credit()]; input.noCredits = false; }
    expect(estimateCashToClose(input, guidance).complete).toBe(true);
    if (kind === "deposit") input.noDeposits = true; else input.noCredits = true;
    incomplete(estimateCashToClose(input, guidance), kind === "deposit" ? "Confirm the deposit answer and entered deposits" : "Confirm the credit answer and entered credits");
  });
  it("requires a price source date without substituting calculation time", () => {
    const { input, guidance } = fixture(); input.price!.sourceRef.sourceDate = null;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Price as-of date: Not on file");
    expect(result.price?.sourceRef.sourceDate).toBeNull();
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
  });
  it("requires explicit title coverage even for a priced selected bundle", () => {
    const { input, guidance } = titleFixture(); delete input.titleCoverage;
    incomplete(estimateCashToClose(input, guidance), "Title coverage: Not on file · Ask your title company");
  });
  it.each(["lender policy", "search"] as const)("does not assume a bundle includes its %s", missing => {
    const { input, guidance } = titleFixture();
    if (missing === "lender policy") input.titleCoverage!.policies = "owner";
    else input.titleCoverage!.search = "no";
    const result = estimateCashToClose(input, guidance);
    const category = missing === "lender policy" ? "lender_title_policy" : "title_search";
    incomplete(result, `${category}: Not on file`);
    expect(result.includedIn.some(row => row.category === category)).toBe(false);
    expect(result.subtotal).toEqual({ lowCents: 8_650_000, highCents: 8_650_000 });
  });
  it("does not sum potentially duplicated government costs when an LE aggregate has unspecified covers", () => {
    const { input, guidance } = replacementFixture();
    input.costs.push({ id: uuid(6), category: "recording_services", label: "Synthetic recording", lowCents: 30_000, highCents: 30_000, timing: "settlement", sourceRef: source(), basisHash: hash });
    expect(estimateCashToClose(input, guidance).settlementFunds).toEqual({ lowCents: 8_200_000, highCents: 8_200_000 });
    delete input.costs[1].covers;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "Loan Estimate grouping: Not on file · Ask your title company");
    expect(result.subtotal).toEqual({ lowCents: 8_200_000, highCents: 8_200_000 });
    expect(result.excludedCosts).toContainEqual(expect.objectContaining({ cost: expect.objectContaining({ id: uuid(6) }), reason: "ambiguous_overlap" }));
  });
  it("does not mark replacement categories covered when its LE source item is unsafe", () => {
    const { input, guidance } = replacementFixture(); input.costs[1].sourceRef.leItem = null;
    const result = estimateCashToClose(input, guidance);
    incomplete(result, "recording_services: Not on file");
    expect(result.includedIn.some(row => row.category === "recording_services")).toBe(false);
    expect(result.subtotal).toEqual({ lowCents: 8_500_000, highCents: 8_500_000 });
  });
});
