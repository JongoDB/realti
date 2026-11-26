import { evaluateCondition, evaluateScope, factValue, knownNoPlace, missingQuestion } from "./conditions";
import { canonicalJson, coverageCausesEnabled, factValueSchema, taxSchema, validateFacts, type Facts, type Scope, type StatePack, type Tax } from "./model";

type Fraction = { n: bigint; d: bigint };
const add = (a: Fraction, b: Fraction): Fraction => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const safeCents = (value: bigint): number => { if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Amount exceeds safe integer cents"); return Number(value); };
function rounded(value: Fraction, mode: Tax["roundCents"]): number {
  const whole = value.n / value.d, remainder = value.n % value.d;
  return safeCents(whole + (mode === "up" && remainder > 0n || mode === "half_up" && remainder * 2n >= value.d ? 1n : 0n));
}
function formulaValue(formula: Tax["formula"], base: bigint): Fraction {
  if (formula.kind === "fixed") return { n: BigInt(formula.cents), d: 1n };
  if (formula.kind === "rate") return { n: base * BigInt(formula.numerator), d: BigInt(formula.denominator) };
  if (formula.kind === "perUnit") return { n: ((base + BigInt(formula.unitCents) - 1n) / BigInt(formula.unitCents)) * BigInt(formula.chargeCents), d: 1n };
  if (formula.mode === "whole_base") {
    const band = formula.bands.find(band => base >= BigInt(band.fromCents) && (band.toCents === null || base < BigInt(band.toCents)))!;
    return formulaValue(band.formula, base);
  }
  return formula.bands.reduce((total, band) => {
    const from = BigInt(band.fromCents), to = band.toCents === null || BigInt(band.toCents) > base ? base : BigInt(band.toCents);
    return to > from ? add(total, formulaValue(band.formula, to - from)) : total;
  }, { n: 0n, d: 1n });
}
type Liability = Tax["liability"];
type Allocation = { buyerCents: number | null; sellerCents: number | null; allocationBasis: "statutory" | "negotiated" | "customary" | "unknown"; statutoryLiability: Liability; customarySplit: Tax["customarySplit"]; assumptions: string[]; gaps: string[]; conflicts: string[] };
function allocation(tax: Tax, cents: number, liability: Liability, facts: Facts): Allocation {
  const result: Allocation = { buyerCents: null, sellerCents: null, allocationBasis: "unknown", statutoryLiability: liability, customarySplit: tax.customarySplit, assumptions: [], gaps: [], conflicts: [] };
  const input = tax.negotiatedBuyerBpsFact ? facts[tax.negotiatedBuyerBpsFact] : undefined;
  const supplied = input?.value;
  const valid = typeof supplied === "number" && Number.isInteger(supplied) && supplied >= 0 && supplied <= 10000 && input?.provenance !== "census";
  if (input && supplied != null && !valid) { result.gaps.push("Not on file: confirm the negotiated allocation with your title company."); return result; }
  if (liability && !liability.overridableByAgreement && valid && BigInt(supplied!) * BigInt(liability.split.denominator) !== BigInt(liability.split.buyerNumerator) * 10000n) {
    result.conflicts.push("Ask your title company to resolve the agreement conflicting with mandatory statutory liability."); result.gaps.push(...result.conflicts); return result;
  }
  let split = liability?.split ?? tax.customarySplit;
  if (valid && (!liability || liability.overridableByAgreement)) {
    split = { buyerNumerator: supplied!, sellerNumerator: 10000 - supplied!, denominator: 10000, remainderTo: "seller" };
    result.allocationBasis = "negotiated";
    result.assumptions.push("Estimate rounding: any residual cent goes to the seller.");
  } else {
    result.allocationBasis = liability ? "statutory" : split ? "customary" : "unknown";
    if (!valid && split) result.assumptions.push(`Using ${result.allocationBasis} allocation; a negotiated agreement is not on file.`);
  }
  if (!split) { result.gaps.push("Not on file: confirm the allocation with your title company."); return result; }
  const total = BigInt(cents), denominator = BigInt(split.denominator);
  if (split.remainderTo === "seller") {
    result.buyerCents = safeCents(total * BigInt(split.buyerNumerator) / denominator);
    result.sellerCents = cents - result.buyerCents;
  } else {
    result.sellerCents = safeCents(total * BigInt(split.sellerNumerator) / denominator);
    result.buyerCents = cents - result.sellerCents;
  }
  return result;
}
export type TaxLine = Allocation & { componentId: string; scope: Scope; taxKind: Tax["taxKind"]; combination: Tax["combination"]; effectiveOn: string | null; ordinaryCents: number | null; amountCents: number | null; possible: (Allocation & { exemptionId: string; amountCents: number; confirmed: false })[]; appliedExemption: string | null; questions: string[] };
// Negotiated allocation values have a component-level gap contract. Other
// invalid facts and invalid provenance envelopes still fail normal validation.
export function factsWithoutInvalidAllocations(pack: StatePack, facts: Facts, additionalKey: string | null = null): Facts {
  const keys = new Set(pack.rules.flatMap(rule => rule.effect.kind === "tax" && rule.effect.negotiatedBuyerBpsFact ? [rule.effect.negotiatedBuyerBpsFact] : []));
  if (additionalKey) keys.add(additionalKey);
  return Object.fromEntries(Object.entries(facts).filter(([key, raw]) => {
    if (!keys.has(key) || raw == null) return true;
    const fact = factValueSchema.parse(raw);
    return fact.value == null || typeof fact.value === "number" && Number.isInteger(fact.value) && fact.value >= 0 && fact.value <= 10000 && fact.provenance !== "census";
  }));
}
export function calculateTax(pack: StatePack, raw: Tax, facts: Facts): TaxLine {
  const tax = taxSchema.parse(raw);
  const closing = factValue(facts, tax.effectiveDateEvent) as { on: string } | undefined;
  const line: TaxLine = { componentId: tax.componentId, scope: tax.scope, taxKind: tax.taxKind, combination: tax.combination, effectiveOn: closing?.on ?? null, ordinaryCents: null, amountCents: null, buyerCents: null, sellerCents: null, allocationBasis: "unknown", statutoryLiability: tax.liability, customarySplit: tax.customarySplit, assumptions: [], gaps: [], conflicts: [], possible: [], appliedExemption: null, questions: [] };
  try {
    // Invalid allocation is a line-level gap, even while the base amount is known.
    const calculationFacts = factsWithoutInvalidAllocations(pack, facts, tax.negotiatedBuyerBpsFact);
    validateFacts(pack, calculationFacts);
    const rawBase = factValue(facts, tax.basis.fact);
    if (rawBase === undefined) { line.gaps.push(missingQuestion(pack, tax.basis.fact)); return line; }
    let base = BigInt(rawBase as number) - BigInt(tax.basis.subtractCents ?? 0);
    if (base < 0n) base = 0n;
    if (tax.basis.capCents !== undefined && base > BigInt(tax.basis.capCents)) base = BigInt(tax.basis.capCents);
    const ordinary = rounded(formulaValue(tax.formula, base), tax.roundCents);
    line.ordinaryCents = ordinary;
    const candidates = tax.exemptions.map(exemption => {
      const attestation = factValue(facts, `taxAttestations.${exemption.exemptionId}`);
      const condition = evaluateCondition(pack, exemption.appliesWhen, calculationFacts);
      const eligible = attestation === "eligible" && facts[`taxAttestations.${exemption.exemptionId}`]?.provenance === "professional_confirmed";
      return { exemption, condition, eligible, relevant: condition.value !== false && attestation !== "ineligible" };
    });
    const applicable = candidates.filter(candidate => candidate.relevant && candidate.condition.value === true && candidate.eligible);
    if (applicable.length > 1) { line.conflicts.push("Not on file: ask your title company to resolve conflicting exemptions."); line.gaps.push(...line.conflicts); return line; }
    const adjusted = (exemption: Tax["exemptions"][number]) => {
      const adjustment = exemption.adjustment;
      if (adjustment.kind === "waive") return 0;
      if (adjustment.kind === "creditCents") return Math.max(0, ordinary - adjustment.cents);
      return Math.min(ordinary, rounded(formulaValue({ kind: "rate", numerator: adjustment.numerator, denominator: adjustment.denominator }, base), tax.roundCents));
    };
    let amount = ordinary, liability = tax.liability;
    const applied = applicable.find(candidate => candidate.eligible);
    if (applied) {
      amount = adjusted(applied.exemption);
      liability = applied.exemption.liabilityOverride ?? liability;
      line.appliedExemption = applied.exemption.exemptionId;
    }
    for (const candidate of candidates.filter(candidate => candidate.relevant && candidate !== applied)) {
      const possibleAmount = adjusted(candidate.exemption);
      line.questions.push(...candidate.condition.questions);
      if (!candidate.eligible) line.questions.push(missingQuestion(pack, `taxAttestations.${candidate.exemption.exemptionId}`));
      line.possible.push({ exemptionId: candidate.exemption.exemptionId, amountCents: possibleAmount, confirmed: false, ...allocation(tax, possibleAmount, candidate.exemption.liabilityOverride ?? tax.liability, facts) });
    }
    line.questions = [...new Set(line.questions)];
    if (line.possible.length) line.assumptions.push("Possible exemption reductions/allocations are unconfirmed alternatives; exemptions are not stacked.");
    line.amountCents = amount;
    const allocated = allocation(tax, amount, liability, facts);
    const assumptions = [...line.assumptions, ...allocated.assumptions];
    Object.assign(line, allocated, { assumptions });
  } catch (error) {
    line.gaps.push(`Not on file: confirm the taxable amount and eligibility with your title company. ${error instanceof Error && error.message === "Amount exceeds safe integer cents" ? error.message : "Invalid or unconfirmed input."}`);
  }
  return line;
}
export type TaxTotals = { lines: TaxLine[]; totalCents: number | null; buyerCents: number | null; sellerCents: number | null; label: "Estimate" | "Known costs subtotal"; gaps: string[]; conflicts: string[] };
export function componentMayApply(pack: StatePack, componentId: string, facts: Facts): boolean {
  const versions = pack.rules.filter(rule => rule.effect.kind === "tax" && rule.effect.componentId === componentId).sort((a, b) => b.version - a.version);
  const effect = versions[0]?.effect;
  if (effect?.kind !== "tax") return true;
  const evaluationFacts = factsWithoutInvalidAllocations(pack, facts);
  if (versions.every(rule => evaluateScope(rule.scope, facts).value === false || evaluateCondition(pack, rule.appliesWhen, evaluationFacts).value === false)) return false;
  const on = (factValue(facts, effect.effectiveDateEvent) as { on: string } | undefined)?.on;
  if (!on) return true;
  const selected = versions.find(rule => rule.effectiveFrom !== null && rule.effectiveFrom <= on)
    ?? versions.find(rule => rule.effectiveFrom === null);
  if (!selected) return true;
  return evaluateScope(selected.scope, facts).value !== false
    && evaluateCondition(pack, selected.appliesWhen, factsWithoutInvalidAllocations(pack, facts)).value !== false;
}
// Jurisdiction inventory only: the calculator retains its priced-line checks.
export function taxCoverageScopes(state: string, facts: Facts): Scope[] | null {
  if (factValue(facts, "home.state") !== state) return null;
  const scopes: Scope[] = [{ state: state }];
  for (const field of ["countyFips", "placeGeoid"]) {
    if (field === "placeGeoid" && knownNoPlace(facts)) continue;
    const value = factValue(facts, `home.${field}`);
    if (typeof value !== "string") return null;
    scopes.push({ state: state, [field]: value });
  }
  // Additional legal districts/subdivisions accumulate independently when present.
  for (const field of ["countySubdivisionGeoid", "schoolDistrictGeoid", "elementarySchoolDistrictGeoid", "secondarySchoolDistrictGeoid", "tractGeoid"]) {
    const value = factValue(facts, `home.${field}`);
    if (typeof value === "string") scopes.push({ state: state, [field]: value });
  }
  return scopes;
}
// Both APIs traverse the same policy. The legacy string API stops at the first
// failure, preserving its ordering and short-circuit behavior.
function* taxCoverageFailures(pack: StatePack, facts: Facts, lines: TaxLine[]): Generator<Tax["taxKind"]> {
  const scopes = taxCoverageScopes(pack.state, facts);
  if (!scopes) { yield* ["transfer", "recordation", "excise"] as const; return; }
  for (const row of pack.coverage.taxes) {
    if (evaluateScope(row.scope, facts).value === "unknown" && (row.zero || row.componentIds.some(id => componentMayApply(pack, id, facts)))) yield row.taxKind;
  }
  for (const scope of scopes) for (const taxKind of ["transfer", "recordation", "excise"] as const) {
    const row = pack.coverage.taxes.find(row => canonicalJson(row.scope) === canonicalJson(scope) && row.taxKind === taxKind);
    if (!row || (!row.zero && row.componentIds.filter(id => componentMayApply(pack, id, facts)).some(componentId => !lines.some(line => line.componentId === componentId && line.amountCents !== null)))) yield taxKind;
  }
}
export function taxCoverageGaps(pack: StatePack, facts: Facts, lines: TaxLine[]): string[] {
  return taxCoverageFailures(pack, facts, lines).next().done ? [] : ["Local rule not on file: ask your title company."];
}
export function taxCoverageGapKinds(pack: StatePack, facts: Facts, lines: TaxLine[]): Tax["taxKind"][] {
  return [...new Set([...taxCoverageFailures(pack, facts, lines), ...lines.filter(line => evaluateScope(line.scope, facts).value === "unknown").map(line => line.taxKind)])];
}
export function combineTaxesWithCoverage(pack: StatePack, suppliedLines: TaxLine[], facts: Facts): { totals: TaxTotals; coverageGapKinds: Tax["taxKind"][] } {
  const gaps: string[] = [], excluded = new Set<string>(), conflicts = new Set<string>();
  const lines = suppliedLines.filter(line => evaluateScope(line.scope, facts).value === true).map(line => structuredClone(line));
  const replacers = new Map<string, TaxLine[]>();
  for (const line of lines) if (line.combination.mode === "replace") for (const targetId of line.combination.replacesComponentIds) {
    const target = lines.find(target => target.componentId === targetId);
    if (!target || target.combination.groupId !== line.combination.groupId || target.effectiveOn !== line.effectiveOn || line.amountCents === null) {
      conflicts.add(line.componentId); if (target) conflicts.add(targetId);
    } else replacers.set(targetId, [...replacers.get(targetId) ?? [], line]);
  }
  for (const [target, replacements] of replacers) {
    if (replacements.length > 1 || replacements.some(replacement => replacers.has(replacement.componentId))) {
      conflicts.add(target); replacements.forEach(line => conflicts.add(line.componentId));
    } else excluded.add(target);
  }
  const duplicates = new Set<string>();
  for (const line of lines) { if (duplicates.has(line.componentId)) conflicts.add(line.componentId); duplicates.add(line.componentId); }
  if (conflicts.size) gaps.push("Not on file: ask your title company to resolve ambiguous components or replacement conflicts.");
  for (const line of lines) if (conflicts.has(line.componentId)) { line.amountCents = null; line.buyerCents = null; line.sellerCents = null; }
  const included = lines.filter(line => !excluded.has(line.componentId) || conflicts.has(line.componentId));
  gaps.push(...included.flatMap(line => line.gaps), ...taxCoverageGaps(pack, facts, lines));
  const unknownScopeLines = suppliedLines.filter(line => evaluateScope(line.scope, facts).value === "unknown");
  if (unknownScopeLines.length) gaps.push("Local rule not on file: ask your title company.");
  // Capture the decision before filtering replaced components out of the public
  // lines, using the same conflict-adjusted prices as the coverage check above.
  const coverageGapKinds = coverageCausesEnabled(pack) ? [...new Set([
    ...taxCoverageGapKinds(pack, facts, lines), ...unknownScopeLines.map(line => line.taxKind),
  ])] : [];
  let totalCents: number | null = 0, buyerCents: number | null = 0, sellerCents: number | null = 0;
  try {
    totalCents = safeCents(included.reduce((sum, line) => sum + BigInt(line.amountCents ?? 0), 0n));
    if (included.some(line => line.buyerCents === null || line.sellerCents === null)) { buyerCents = null; sellerCents = null; }
    else { buyerCents = safeCents(included.reduce((sum, line) => sum + BigInt(line.buyerCents!), 0n)); sellerCents = safeCents(included.reduce((sum, line) => sum + BigInt(line.sellerCents!), 0n)); }
  } catch { gaps.push("Not on file: cost subtotal exceeds safe integer cents."); totalCents = null; buyerCents = null; sellerCents = null; }
  return { coverageGapKinds, totals: { lines: included, totalCents, buyerCents, sellerCents, gaps: [...new Set(gaps)], conflicts: [...new Set([...(conflicts.size ? ["Not on file: ask your title company to resolve ambiguous components or replacement conflicts."] : []), ...included.flatMap(line => line.conflicts)])], label: gaps.length ? "Known costs subtotal" : "Estimate" } };
}
export function combineTaxes(pack: StatePack, suppliedLines: TaxLine[], facts: Facts): TaxTotals {
  return combineTaxesWithCoverage(pack, suppliedLines, facts).totals;
}
