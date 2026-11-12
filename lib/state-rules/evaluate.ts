import { calculatePeriod } from "./periods";
import { calculateTax, combineTaxes, factsWithoutInvalidAllocations, taxCoverageGaps } from "./taxes";
import { evaluateCondition, evaluateScope, factValue, missingQuestion } from "./conditions";
import { askRoleLabel, canonicalJson, dateSchema, feeSchema, ruleContentHash, topics, validateFacts, type Facts, type Rule, type StatePack } from "./model";

export type RuleCheck = { ruleId: string; version: number; contentHash: string; result: "pass" | "mismatch" | "insufficient_evidence" };
export const notice = "AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.";
export function calculateFee(pack: StatePack, raw: Extract<Rule["effect"], { kind: "fee" }>, facts: Facts) {
  const fee = feeSchema.parse(raw); validateFacts(pack, facts);
  const value = "fixedCents" in fee.amount ? fee.amount.fixedCents : factValue(facts, fee.amount.fact);
  return { ...fee, amountCents: typeof value === "number" ? value : null, questions: value === undefined && "fact" in fee.amount ? [missingQuestion(pack, fee.amount.fact)] : [], notice, label: "Estimate" as const };
}
const topicRole = (topic: typeof topics[number]) => topic === "attorney_review" || topic === "property_regime" || topic === "disclosure" ? "attorney" : topic === "taxes" || topic === "funding" ? "title company" : "agent";
function topicGaps(pack: StatePack, facts: Facts): string[] {
  return topics.filter(topic => !pack.coverage.topics.some(entry => entry.topic === topic && evaluateScope(entry.scope, facts).value === true)).map(topic => `Not on file: confirm ${topic.replaceAll("_", " ")} with your ${topicRole(topic)}.`);
}
export function readiness(pack: StatePack, facts: Facts, currentRules: Rule[], taxLines: ReturnType<typeof calculateTax>[] = []) {
  const gaps = [...topicGaps(pack, facts), ...taxCoverageGaps(pack, facts, taxLines)];
  const entriesReady = pack.readiness.every(entry => (entry.status === "ready" || entry.key === "enrichment" && entry.status === "not-applicable") && entry.reviewer && entry.reviewedAt && entry.source);
  const relevantRules = pack.rules.filter(rule => evaluateScope(rule.scope, facts).value !== false);
  const rulesReady = pack.rules.length > 0 && [...new Set(relevantRules.map(rule => rule.ruleId))].every(id => currentRules.some(rule => rule.ruleId === id && rule.status === "Confirmed"));
  return { ready: !pack.fixtureOnly && entriesReady && rulesReady && !gaps.length, fixtureOnly: pack.fixtureOnly, gaps, entries: pack.readiness };
}
export type Proposal = { rule: Rule; explanatoryOnly: boolean; effectiveDateLabel: string; calculation: ReturnType<typeof calculatePeriod> | ReturnType<typeof calculateFee> | ReturnType<typeof calculateTax> | null; notice: string; fixtureOnly: boolean };
export type Evaluation = { proposals: Proposal[]; unknown: { ruleId: string; version: number; missing: string[]; questions: string[] }[]; gaps: string[]; conflicts: string[]; taxes: ReturnType<typeof combineTaxes> | null; readiness: ReturnType<typeof readiness> | null; notice: string };

// Packs are parsed/validated at the boundary. Runtime status projections/checks
// are supplied separately by the caller; no IO or implicit trust in a file check.
export function createRuleEngine(input: StatePack | StatePack[], checks: RuleCheck[]) {
  const packs = structuredClone(Array.isArray(input) ? input : [input]);
  const states = new Map<string, StatePack>();
  const versions = new Map<string, Rule>();
  const selectors = new Map<string, string>();
  for (const pack of [...packs].sort((a, b) => a.release - b.release)) {
    const previous = states.get(pack.state);
    if (previous) {
      for (const fact of pack.facts) {
        const prior = previous.facts.find(prior => prior.key === fact.key);
        if (prior) {
          const priorShape = Object.fromEntries(Object.entries(prior).filter(([key]) => !["label", "askRole"].includes(key)));
          const shape = Object.fromEntries(Object.entries(fact).filter(([key]) => !["label", "askRole"].includes(key)));
          if (canonicalJson(priorShape) !== canonicalJson(shape)) throw new Error(`Fact type/meaning changed: ${fact.key}`);
        }
      }
      for (const calendar of pack.calendars) {
        const prior = previous.calendars.find(prior => prior.calendarId === calendar.calendarId && prior.version === calendar.version);
        if (prior && canonicalJson(prior) !== canonicalJson(calendar)) throw new Error("Calendar version content conflict");
      }
    }
    const combined: StatePack = previous ? { ...pack, facts: [...previous.facts.filter(fact => !pack.facts.some(next => next.key === fact.key)), ...pack.facts], calendars: [...previous.calendars.filter(calendar => !pack.calendars.some(next => next.calendarId === calendar.calendarId && next.version === calendar.version)), ...pack.calendars], sources: [...previous.sources.filter(source => !pack.sources.some(next => next.sourceId === source.sourceId)), ...pack.sources.map(source => ({ ...source, snapshots: [...previous.sources.find(prior => prior.sourceId === source.sourceId)?.snapshots.filter(snapshot => !source.snapshots.some(next => next.hash === snapshot.hash)) ?? [], ...source.snapshots] }))] } : pack;
    states.set(pack.state, combined);
    for (const rule of pack.rules) {
      const key = `${rule.ruleId}:${rule.version}`;
      const prior = versions.get(key);
      if (prior && ruleContentHash(prior) !== ruleContentHash(rule)) throw new Error(`Immutable rule content conflict: ${key}`);
      if (selectors.has(rule.ruleId) && selectors.get(rule.ruleId) !== canonicalJson(rule.effectiveAt)) throw new Error(`Stable rule ID changed effectiveAt: ${rule.ruleId}`);
      selectors.set(rule.ruleId, canonicalJson(rule.effectiveAt));
      versions.set(key, rule);
    }
  }
  // Stable IDs accumulate across releases; dropping a JSON row is not deletion.
  for (const pack of states.values()) pack.rules = [...versions.values()].filter(rule => rule.scope.state === pack.state);
  return { evaluateRules(facts: Facts, asOfDate: string): Evaluation {
    dateSchema.parse(asOfDate);
    const state = factValue(facts, "home.state");
    const pack = typeof state === "string" ? states.get(state) : undefined;
    if (!pack) {
      validateFacts({ facts: [] }, facts);
      return { proposals: [], unknown: [], gaps: [...topics.map(topic => `Not on file: confirm ${topic.replaceAll("_", " ")} with your ${topicRole(topic)}.`), "Local rule not on file: ask your title company."], conflicts: [], taxes: null, readiness: null, notice };
    }
    const evaluationFacts = factsWithoutInvalidAllocations(pack, facts);
    validateFacts(pack, evaluationFacts);
    const result: Evaluation = { proposals: [], unknown: [], gaps: topicGaps(pack, facts), conflicts: [], taxes: null, readiness: null, notice };
    const currentRules: Rule[] = [];
    const grouped = new Map<string, Rule[]>();
    for (const rule of pack.rules) grouped.set(rule.ruleId, [...grouped.get(rule.ruleId) ?? [], rule]);
    const unknown = (rule: Rule, missing: string[]) => {
      const questions = missing.map(key => missingQuestion(pack, key));
      result.unknown.push({ ruleId: rule.ruleId, version: rule.version, missing, questions }); result.gaps.push(...questions);
    };
    for (const group of grouped.values()) {
      // Scope precedes conditions/selection questions. Versions under one ID may
      // change local scope, but unrelated states never create transaction asks.
      const relevant = group.filter(rule => evaluateScope(rule.scope, facts).value !== false);
      if (!relevant.length) continue;
      const reference = relevant[0];
      const date = reference.effectiveAt === "as_of" ? asOfDate : (factValue(facts, reference.effectiveAt.eventKey) as { on: string } | undefined)?.on;
      if (!date) { unknown(reference, reference.effectiveAt === "as_of" ? [] : [reference.effectiveAt.eventKey]); continue; }
      const established = group.filter(rule => rule.effectiveFrom !== null && rule.effectiveFrom <= date).sort((a, b) => b.version - a.version);
      const selected = established[0] ?? group.filter(rule => rule.effectiveFrom === null).sort((a, b) => b.version - a.version)[0];
      if (!selected) { result.gaps.push(`Not on file: ${reference.ruleId} has no effective version for ${date}; ask your ${askRoleLabel(reference.askRole)}.`); continue; }
      const scope = evaluateScope(selected.scope, facts);
      if (scope.value === false) continue;
      if (scope.value === "unknown") { unknown(selected, scope.missing); continue; }
      const usable = !(selected.effectiveTo !== null && selected.effectiveTo <= date)
        && !["needs-re-check", "retired"].includes(selected.status)
        && checks.filter(check => check.ruleId === selected.ruleId && check.version === selected.version && check.contentHash === ruleContentHash(selected)).at(-1)?.result === "pass";
      const explanatoryOnly = selected.effectiveFrom === null;
      const operativeDateKnown = !explanatoryOnly || !["period", "fee", "tax"].includes(selected.effect.kind);
      if (usable && operativeDateKnown) currentRules.push(selected);
      const condition = evaluateCondition(pack, selected.appliesWhen, evaluationFacts);
      if (condition.value === false) continue;
      if (condition.value === "unknown") { unknown(selected, condition.missing); continue; }
      if (!usable) {
        result.gaps.push(`Not on file: ${selected.ruleId} selected version ${selected.version} is expired, stale, retired, or unchecked; ask your ${askRoleLabel(selected.askRole)}.`); continue;
      }
      if (!operativeDateKnown) { result.gaps.push(`Not on file: confirm the source effective date for ${selected.ruleId} with your ${askRoleLabel(selected.askRole)}.`); continue; }
      const effect = selected.effect;
      const calculation = effect.kind === "period" ? calculatePeriod(pack, effect, evaluationFacts) : effect.kind === "fee" ? calculateFee(pack, effect, evaluationFacts) : effect.kind === "tax" ? calculateTax(pack, effect, facts) : null;
      if (calculation) {
        if ("gaps" in calculation) result.gaps.push(...calculation.gaps);
        if ("questions" in calculation) result.gaps.push(...calculation.questions);
      }
      result.proposals.push({ rule: structuredClone(selected), calculation, explanatoryOnly, effectiveDateLabel: selected.effectiveFrom ?? "Not on file", notice, fixtureOnly: pack.fixtureOnly });
    }
    const lines = result.proposals.flatMap(proposal => proposal.calculation && "componentId" in proposal.calculation ? [proposal.calculation] : []);
    result.taxes = combineTaxes(pack, lines, facts);
    result.gaps.push(...result.taxes.gaps);
    result.conflicts.push(...result.taxes.gaps.filter(gap => /conflict|ambiguous/.test(gap)));
    result.readiness = readiness(pack, facts, currentRules, lines);
    result.gaps = [...new Set(result.gaps)];
    return result;
  } };
}
export function toCoreSource(rule: Rule, pack: StatePack) {
  const citation = rule.citations[0];
  const source = pack.sources.find(source => source.sourceId === citation.sourceId);
  if (!source) throw new Error("Rule source not on file");
  return { source_kind: "state_rule" as const, source_rule_key: rule.ruleId, source_rule_version: String(rule.version), source_url: source.url, source_quote: citation.quote, source_locator: `${citation.locator.section}${citation.locator.page === null ? "" : ` · page ${citation.locator.page}`}` };
}
