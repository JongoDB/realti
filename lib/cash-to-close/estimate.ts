// Internal calculation for already-authorized server input. No user path calls this module until RLT-48 PR2.
import "server-only";
import { notice } from "../state-rules/evaluate";
import { nonTaxCostCategoryKeys, type CostCategoryKey } from "./categories";
import { parseCostInput, type EstimateInput, type GuidanceInput, type SourceRef } from "./model";
import { projectRuleCosts } from "./rules";
import { resolveCostPrecedence } from "./loan-estimate";
import { resolveCustomaryPayers } from "./payers";

export type CentRange = { lowCents: number; highCents: number };
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
function checked(value: bigint): number {
  if (value > maxSafe || value < -maxSafe) throw new Error("Estimate arithmetic exceeds the supported range");
  return Number(value);
}
function add(ranges: CentRange[]): CentRange | null {
  if (!ranges.length) return null;
  return {
    lowCents: checked(ranges.reduce((sum, range) => sum + BigInt(range.lowCents), 0n)),
    highCents: checked(ranges.reduce((sum, range) => sum + BigInt(range.highCents), 0n)),
  };
}
function sourceItemKnown(source: SourceRef): boolean {
  return source.kind !== "loan_estimate" || Boolean(source.leSection?.trim() && source.leItem?.trim());
}
const borrowingOnly = new Set<CostCategoryKey>(["loan_origination", "discount_points", "appraisal", "other_lender_services", "lender_title_policy", "prepaid_interest", "initial_escrow"]);

export function estimateCashToClose(raw: EstimateInput, guidance: GuidanceInput) {
  const input = parseCostInput(raw);
  const ruleCosts = projectRuleCosts(guidance);
  const cashOnlyExclusions = input.financing === "cash" ? input.costs.filter(cost => borrowingOnly.has(cost.category)) : [];
  const calculationInput = cashOnlyExclusions.length ? { ...input, costs: input.costs.filter(cost => !borrowingOnly.has(cost.category)) } : input;
  const resolved = resolveCostPrecedence(calculationInput, ruleCosts);
  const gaps = [...resolved.gaps];
  const funding: CentRange[] = [];
  const price = input.price;
  if (!price || price.needsConfirmation) gaps.push("Down payment or purchase funds not included");
  else if (input.financing === "cash") funding.push({ lowCents: price.amountCents, highCents: price.amountCents });
  else if (!input.financing || !input.downPayment) gaps.push("Down payment or purchase funds not included");
  else {
    const cents = input.downPayment.mode === "cents" ? input.downPayment.value
      : checked((BigInt(price.amountCents) * BigInt(input.downPayment.value) + 5000n) / 10000n);
    if (cents > price.amountCents) throw new Error("Down payment exceeds the confirmed price");
    funding.push({ lowCents: cents, highCents: cents });
  }
  if (!input.financing) gaps.push("Financing: Not on file · Ask your lender");
  if (price && price.sourceRef.sourceDate === null) gaps.push("Price as-of date: Not on file");
  if (price && !sourceItemKnown(price.sourceRef)) gaps.push("Price source item: Not on file");
  const safelyPriced = resolved.costs.filter(cost => !cost.needsConfirmation && sourceItemKnown(cost.sourceRef) && !(input.financing === "cash" && borrowingOnly.has(cost.category)));
  for (const cost of resolved.costs) {
    if (input.notApplicable.includes(cost.category)) gaps.push(`${cost.category}: Confirm Not applicable and the entered cost`);
    if (cost.needsConfirmation) gaps.push(`${cost.label}: Needs confirmation`);
    if (!sourceItemKnown(cost.sourceRef)) gaps.push(`${cost.label}: Loan Estimate section and item: Not on file`);
    if (cost.sourceRef.sourceDate === null) gaps.push(`${cost.label}: As-of date: Not on file`);
    if (["provider_quote", "professional_report"].includes(cost.sourceRef.kind) && !cost.sourceRef.providerRole) gaps.push(`${cost.label}: Provider role: Not on file`);
    if (cost.timing === "unknown") gaps.push(`${cost.label}: Payment timing: Not on file`);
  }
  const coveredBy = new Map<CostCategoryKey, Set<string>>();
  const cover = (category: CostCategoryKey, costId: string) => {
    const ids = coveredBy.get(category) ?? new Set<string>();
    ids.add(costId); coveredBy.set(category, ids);
  };
  for (const inclusion of resolved.trustedCoveredCategories) {
    for (const costId of inclusion.costIds) {
      if (safelyPriced.some(cost => cost.id === costId)) cover(inclusion.category, costId);
    }
  }
  for (const category of nonTaxCostCategoryKeys) {
    if (input.financing === "cash" && borrowingOnly.has(category)) continue;
    if (!input.notApplicable.includes(category) && !coveredBy.has(category) && !safelyPriced.some(cost => cost.category === category)) gaps.push(`${category}: Not on file`);
  }
  const settlement = [...safelyPriced.filter(cost => cost.timing === "settlement"), ...resolved.ruleLines.filter(line => line.timing === "settlement")];
  let subtotal: CentRange | null;
  try {
    subtotal = add([...funding, ...settlement.map(line => ({ lowCents: line.lowCents, highCents: line.highCents }))]);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "Estimate arithmetic exceeds the supported range") throw error;
    subtotal = null;
    gaps.push("Settlement costs exceed the supported range · Ask your title company");
  }
  if (!input.noCredits && !input.credits.length) gaps.push("Credits: Not on file · Ask your lender or title company");
  if (!input.noAdditionalCosts) gaps.push("Other settlement costs: Not on file · Ask your title company");
  const paidFeePriceCredits: { costId: string; ruleId: string; version: number; amountCents: number }[] = [];
  for (const cost of resolved.costs) {
    if (!cost.ruleBinding) {
      if (cost.creditConfirmation) gaps.push("Price credit lacks a current rule fee binding · Ask your title company");
      continue;
    }
    const tax = resolved.references.find(row => row.kind === "tax" && row.ruleId === cost.ruleBinding!.ruleId && row.version === cost.ruleBinding!.version);
    if (tax && resolved.replacements.some(row => row.costId === cost.id && row.componentIds.includes(tax.componentId ?? ""))) {
      if (cost.creditConfirmation) gaps.push("Price credit lacks a current rule fee binding · Ask your title company");
      continue;
    }
    const reference = resolved.references.find(row => row.kind === "fee" && row.ruleId === cost.ruleBinding!.ruleId && row.version === cost.ruleBinding!.version);
    if (!reference?.fee || !reference.monetaryGuidanceAllowed || !reference.included) {
      gaps.push("Rule fee binding: Not on file · Ask your title company");
      continue;
    }
    const fee = reference.fee;
    if (cost.timing !== "already_paid") {
      if (cost.creditConfirmation) gaps.push("Fee price credit needs reported payment before deduction");
      continue;
    }
    if (fee.creditedAtClosing === "no") {
      if (cost.creditConfirmation) gaps.push("Fee credit treatment conflicts with the rule · Ask your title company");
      continue;
    }
    const confirmation = cost.creditConfirmation;
    const group = resolved.costs.filter(row => row.ruleBinding?.ruleId === reference.ruleId && row.ruleBinding.version === reference.version);
    const charged = add(group);
    const amountMatches = fee.amountCents !== null && charged !== null && charged.highCents <= fee.amountCents;
    if (fee.creditedAtClosing !== "yes" || !confirmation || !["title", "attorney"].includes(confirmation.role)
      || cost.needsConfirmation || !sourceItemKnown(cost.sourceRef) || cost.sourceRef.sourceDate === null || cost.lowCents !== cost.highCents
      || !amountMatches || cost.includedCreditIds?.length) {
      gaps.push("Confirm the paid fee's amount and price-credit treatment with your title company or attorney");
      continue;
    }
    paidFeePriceCredits.push({ costId: cost.id, ruleId: reference.ruleId, version: reference.version, amountCents: cost.lowCents });
  }
  if (!input.noDeposits && !input.deposits.length && !paidFeePriceCredits.length) gaps.push("Deposits: Not on file · Ask your title company");
  const includedCredits = new Set(resolved.costs.flatMap(cost => cost.includedCreditIds ?? []));
  const confirmedDeposits = input.deposits.filter(payment => {
    const usable = !payment.needsConfirmation && sourceItemKnown(payment.sourceRef) && payment.sourceRef.sourceDate !== null && payment.confirmation
      && ["title", "attorney"].includes(payment.confirmation.role);
    if (!usable) gaps.push("Deposit needs title company or attorney confirmation of its amount and credit treatment");
    if (includedCredits.has(payment.id)) gaps.push("Deposit is already included in another entered figure");
    return usable && !includedCredits.has(payment.id);
  });
  const confirmedCredits = input.credits.filter(payment => {
    const roles = payment.kind === "lender" || payment.kind === "assistance" ? ["lender"] : ["title", "attorney"];
    const usable = payment.kind && !payment.needsConfirmation && sourceItemKnown(payment.sourceRef) && payment.sourceRef.sourceDate !== null && payment.confirmation
      && roles.includes(payment.confirmation.role);
    if (!usable) gaps.push("Credit needs the appropriate professional confirmation of its amount and credit treatment");
    if (includedCredits.has(payment.id)) gaps.push("Credit is already included in another entered figure");
    return usable && !includedCredits.has(payment.id);
  });
  if (input.noDeposits && input.deposits.length) gaps.push("Confirm the deposit answer and entered deposits");
  if (input.noCredits && input.credits.length) gaps.push("Confirm the credit answer and entered credits");
  const depositCents = checked([...confirmedDeposits, ...paidFeePriceCredits].reduce((sum, payment) => sum + BigInt(payment.amountCents), 0n));
  const creditCents = checked(confirmedCredits.reduce((sum, payment) => sum + BigInt(payment.amountCents), 0n));
  const uniqueGaps = [...new Set(gaps)];
  const reconciled = uniqueGaps.length === 0 && subtotal !== null;
  const settlementFunds = reconciled && subtotal !== null ? {
    lowCents: checked(BigInt(subtotal.lowCents) - BigInt(depositCents) - BigInt(creditCents)),
    highCents: checked(BigInt(subtotal.highCents) - BigInt(depositCents) - BigInt(creditCents)),
  } : null;
  const needsReview = settlementFunds !== null && settlementFunds.lowCents < 0;
  return {
    label: needsReview ? "Calculation needs review" as const : reconciled ? "Estimated cash to close" as const : "Known costs subtotal" as const,
    complete: reconciled && !needsReview,
    settlementFunds, needsReview,
    reviewMessage: needsReview ? "Calculation needs review · Ask your lender or title company" : null,
    confirmedDeductions: { depositCents, creditCents }, paidFeePriceCredits,
    payments: { deposits: structuredClone(input.deposits), credits: structuredClone(input.credits) },
    estimateNotice: "Estimate, not a Loan Estimate", notice,
    help: input.financing === "cash" ? "Ask your title company or attorney for your settlement statement"
      : "Use your lender's Loan Estimate and Closing Disclosure for its loan terms and closing figures. Confirm settlement figures with your title company or attorney.",
    helpLinks: [
      { label: "Loan Estimate", url: "https://www.consumerfinance.gov/owning-a-home/loan-estimate/" },
      { label: "Closing Disclosure", url: "https://www.consumerfinance.gov/owning-a-home/closing-disclosure/" },
    ],
    calculatedAt: input.calculatedAt, subtotal, gaps: uniqueGaps,
    price: input.price, financing: input.financing,
    costs: structuredClone(resolved.costs), ruleLines: structuredClone(resolved.ruleLines),
    includedIn: [...coveredBy].map(([category, ids]) => ({ category, costIds: [...ids] })),
    ruleReferences: resolved.references,
    guidanceGaps: [...ruleCosts.guidanceGaps ?? []],
    excludedCosts: [...resolved.excludedCosts, ...cashOnlyExclusions.map(cost => ({ cost, reason: "not_applicable" as const }))], replacements: resolved.replacements,
    displayTotals: resolved.displayTotals ?? [],
    customaryPayers: resolveCustomaryPayers(guidance),
    beforeClosing: add(safelyPriced.filter(cost => cost.timing === "before_closing")),
    reportedAlreadyPaid: add(safelyPriced.filter(cost => cost.timing === "already_paid")),
    unknownTiming: safelyPriced.filter(cost => cost.timing === "unknown"),
  };
}
export type CashToCloseEstimate = ReturnType<typeof estimateCashToClose>;
