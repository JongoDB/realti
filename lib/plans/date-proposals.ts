import { createHash } from "node:crypto";
import { addressKey } from "../jurisdictions/model";
import { createRuleEngine, type RulePin } from "../state-rules/evaluate";
import { missingQuestion } from "../state-rules/conditions";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { canonicalJson, nationalFacts, ruleContentHash, type Facts, type FactValue, type Rule, type StatePack } from "../state-rules/model";
import { propertyZone, toCoreFields, type CountingConvention } from "../state-rules/periods";
import { selectRuleVersion } from "../state-rules/selection";
import type { DateProposal } from "./origins";
import type { GenerationInput } from "./proposals";

const digest = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
function semanticInputs(inputs: Record<string, FactValue | null | undefined>) {
  return Object.fromEntries(Object.entries(inputs).map(([key, fact]) => [key, fact ? { value: fact.value, provenance: fact.provenance } : null]));
}
function semanticConvention(convention: CountingConvention) {
  // Only envelope recording times are omitted. Do not recursively strip keys
  // from fact values: event instants and declared as-of inputs remain evidence.
  return { ...convention, inputs: semanticInputs(convention.inputs), absoluteDate: convention.absoluteDate
    ? { on: convention.absoluteDate.on, provenance: convention.absoluteDate.provenance } : null };
}
export function dateReviewHash(proposal: DateProposal | null) {
  return digest(proposal === null ? null : { on: proposal.on, convention: semanticConvention(proposal.convention), ruleVersion: proposal.ruleVersion });
}
export function sameDateProposal(left: DateProposal | null, right: DateProposal | null) {
  if (left === null || right === null) return left === right;
  return left.inputHash === right.inputHash && dateReviewHash(left) === dateReviewHash(right);
}
export function relevantRuleFacts(rule: Rule, facts: Facts, pack: Pick<StatePack, "facts">) {
  const keys = new Set<string>(["home.state"]);
  const known = new Set([...Object.keys(nationalFacts), ...pack.facts.map(fact => fact.key)]);
  const scan = (value: unknown) => {
    if (typeof value === "string" && known.has(value)) keys.add(value);
    else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === "object") Object.values(value).forEach(scan);
  };
  scan(rule.appliesWhen); scan(rule.effect); scan(rule.effectiveAt);
  for (const key of Object.keys(rule.scope)) keys.add(key === "state" ? "home.state" : `home.${key}`);
  if (rule.effect.kind === "period") { keys.add("home.timeZone"); keys.add("home.countyFips"); }
  return Object.fromEntries([...keys].sort().map(key => [key, facts[key] ?? null]));
}

// Exact-pin arithmetic and eligibility are shared by writes and read-only views.
// Plan additionally needs a property zone even for date-only arithmetic.
export function calculateDateProposal(input: GenerationInput, pin: RulePin) {
  const packs = input.packs.filter(pack => !pack.fixtureOnly);
  const latest = [...packs].sort((a, b) => b.release - a.release)[0];
  const declarations = [...new Map([...packs].sort((a, b) => a.release - b.release).flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const facts = toRulesFacts(input.facts, input.home, { facts: declarations });
  const zone = propertyZone(latest ?? { countyTimeZones: [] }, facts);
  const asOf = new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(input.now);
  const engine = createRuleEngine(packs, input.checks);
  const result = engine.evaluatePinnedPeriod(pin, facts, asOf);
  const blocked = (code: "ineligible" | "not_found", missing: string[] = [], questions: string[] = []) => ({ eligible: false as const, code, proposal: null, missing, questions });
  if (!result.ok) return blocked(result.code, result.missing, result.questions);
  if (!input.home || !(input.privateUse || result.rule.status === "Confirmed" && engine.evaluateRules(facts, asOf).readiness?.ready)) return blocked("ineligible");
  const calculation = result.calculation;
  const missing = [...new Set([...calculation.missing, ...(!zone ? ["home.timeZone"] : [])])];
  const questions = [...new Set([...calculation.questions, ...(!zone ? [missingQuestion(result.pack, "home.timeZone")] : [])])];
  const convention = { ...calculation.convention, propertyZone: zone, computedUtc: !zone ? null : calculation.convention.computedUtc };
  const on = missing.length || questions.length ? null : calculation.on;
  const selected = selectRuleVersion(result.pack.rules.filter(rule => rule.ruleId === pin.ruleId), facts, asOf)?.selected;
  const proposal: DateProposal = { on, convention, ruleVersion: String(pin.version), inputHash: digest({
    context: `home:${input.home.id}:${addressKey(input.home)}`, rule: ruleContentHash(result.rule),
    // Evaluate at the current date on every call, but bind the selected evidence
    // rather than the wall date itself. A real version/status/check change stales
    // the guard; passing midnight within the same eligible selection does not.
    selection: selected ? { rule: ruleContentHash(selected), status: selected.status, verified: selected.lastVerifiedAt,
      checks: input.checks.filter(check => check.ruleId === selected.ruleId && check.version === selected.version) } : null,
    facts: semanticInputs(relevantRuleFacts(result.rule, facts, result.pack)), status: result.rule.status, verified: result.rule.lastVerifiedAt,
    checks: input.checks.filter(check => check.ruleId === pin.ruleId && check.version === pin.version),
    declarations, calendars: result.pack.calendars.filter(calendar => calendar.calendarId === convention.period.calendarId && calendar.version === convention.period.calendarVersion),
    zones: result.pack.countyTimeZones, privateUse: input.privateUse, on, convention: semanticConvention(convention),
  }) };
  const coreFields = toCoreFields(result.pack, convention.period, facts);
  return { eligible: true as const, proposal, missing, questions, coreFields: { ...coreFields, due_on: on, counting_convention: convention } };
}
