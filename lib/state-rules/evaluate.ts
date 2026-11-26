import { selectRuleVersion } from "./selection";
import { calculatePeriod } from "./periods";
import { calculateTax, combineTaxes, combineTaxesWithCoverage, factsWithoutInvalidAllocations, taxCoverageGaps, taxCoverageGapKinds } from "./taxes";
import { evaluateCondition, evaluateScope, factValue, knownNoPlace, missingQuestion } from "./conditions";
import { askRoleLabel, canonicalJson, coverageCausesSchema, coverageCausesEnabled as displaysCoverageCauses, localTopicLabel, dateSchema, feeSchema, ruleContentHash, topics, validateFacts, nationalFacts, type Facts, type Rule, type StatePack } from "./model";

export type RuleCheck = { ruleId: string; version: number; contentHash: string; result: "pass" | "mismatch" | "insufficient_evidence" };
export type RulePin = { ruleId: string; version: number };
export function ruleUsable(rule: Rule, date: string, checks: RuleCheck[]) {
  return !(rule.effectiveTo !== null && rule.effectiveTo <= date)
    && !["needs-re-check", "retired"].includes(rule.status)
    && checks.filter(check => check.ruleId === rule.ruleId && check.version === rule.version && check.contentHash === ruleContentHash(rule)).at(-1)?.result === "pass";
}
export const notice = "AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.";
export function calculateFee(pack: StatePack, raw: Extract<Rule["effect"], { kind: "fee" }>, facts: Facts) {
  const fee = feeSchema.parse(raw); validateFacts(pack, facts);
  const value = "fixedCents" in fee.amount ? fee.amount.fixedCents : factValue(facts, fee.amount.fact);
  return { ...fee, amountCents: typeof value === "number" ? value : null, questions: value === undefined && "fact" in fee.amount ? [missingQuestion(pack, fee.amount.fact)] : [], notice, label: "Estimate" as const };
}
export type StructuredGap = { text: string; ruleId: string | null; topic: string | null; askRole: Rule["askRole"]; coverageCauses?: string[] };
export const topicAskRole = (topic: typeof topics[number]): Rule["askRole"] => topic === "attorney_review" || topic === "property_regime" || topic === "disclosure" ? "attorney" : topic === "taxes" || topic === "funding" ? "title" : "agent";
const topicGap = (topic: typeof topics[number]): StructuredGap => ({ text: `Not on file: confirm ${topic.replaceAll("_", " ")} with your ${askRoleLabel(topicAskRole(topic))}.`, ruleId: null, topic, askRole: topicAskRole(topic) });
function topicGaps(pack: StatePack, facts: Facts): StructuredGap[] {
  return topics.filter(topic => !pack.coverage.topics.some(entry => entry.topic === topic && evaluateScope(entry.scope, facts).value === true)).map(topicGap);
}
const localGap = (text: string): StructuredGap => ({ text, ruleId: null, topic: null, askRole: "title" });
const localTopicGapText = "Local rule not on file: ask your title company.";
function unionCoverageCauses(gaps: StructuredGap[]): string[] | undefined {
  const values = [...new Set(gaps.flatMap(gap => gap.coverageCauses ?? []))].sort();
  return values.length ? coverageCausesSchema.parse(values) : undefined;
}
function taxGap(pack: StatePack, kinds: ReturnType<typeof taxCoverageGapKinds>, text: string): StructuredGap {
  const gap = localGap(text);
  if (text !== localTopicGapText || !displaysCoverageCauses(pack)) return gap;
  const labels = { transfer: "Transfer tax", recordation: "Recordation tax", excise: "Excise tax" };
  const causes = kinds.map(kind => labels[kind]).sort();
  return causes.length ? { ...gap, coverageCauses: coverageCausesSchema.parse(causes) } : gap;
}
// currentRules is the selected, checked inventory collected before appliesWhen.
// Transaction unknowns affect proposals, not whether this locality was researched.
export function localTopicGaps(pack: StatePack, facts: Facts, currentRules: Rule[]): StructuredGap[] {
  const missing = new Map<typeof topics[number], string[]>();
  for (const entry of pack.coverage.localTopics ?? []) {
    const { topic, scopeField } = entry;
    if (scopeField === "placeGeoid" && knownNoPlace(facts)) continue;
    const target = factValue(facts, `home.${scopeField}`);
    const covered = typeof target === "string" && pack.coverage.topics.some(row =>
      row.topic === topic && row.scope[scopeField] === target && evaluateScope(row.scope, facts).value === true
      && row.ruleIds.some(id => currentRules.some(rule =>
        rule.ruleId === id && rule.topic === topic && rule.scope[scopeField] === target
        && evaluateScope(rule.scope, facts).value === true)));
    if (!covered) missing.set(topic, [...missing.get(topic) ?? [], localTopicLabel(entry)]);
  }
  return [...missing].map(([topic, labels]) => ({ text: localTopicGapText, ruleId: null, topic, askRole: "title", ...(displaysCoverageCauses(pack) ? { coverageCauses: coverageCausesSchema.parse([...new Set(labels)].sort()) } : {}) }));
}
function withLocalTopicGaps(gaps: StructuredGap[], local: StructuredGap[], presentation?: StructuredGap): StructuredGap[] {
  // Keep each declared topic's metadata even when tax coverage uses the same text.
  // With no missing local declaration, legacy ordering/deduplication is unchanged.
  if (!local.length) return gaps;
  const causes = unionCoverageCauses([...gaps.filter(gap => gap.text === localTopicGapText), ...local, ...(presentation ? [presentation] : [])]);
  return [...gaps.filter(gap => gap.text !== localTopicGapText), ...local.map(gap => causes ? { ...gap, coverageCauses: causes } : gap)];
}
export function deduplicateGaps(gaps: StructuredGap[]): StructuredGap[] {
  const rank = (gap: StructuredGap) => gap.topic === null ? topics.length : topics.indexOf(gap.topic as typeof topics[number]);
  const preferred = (a: StructuredGap, b: StructuredGap) => Number(b.ruleId !== null) - Number(a.ruleId !== null) || rank(a) - rank(b) || (a.ruleId ?? "").localeCompare(b.ruleId ?? "");
  const byText = new Map<string, StructuredGap>();
  for (const gap of gaps) {
    const prior = byText.get(gap.text);
    const winner = !prior || preferred(gap, prior) < 0 ? gap : prior;
    const causes = unionCoverageCauses(prior ? [prior, gap] : [gap]);
    byText.set(gap.text, causes ? { ...winner, coverageCauses: causes } : winner);
  }
  return [...byText.values()];
}
export function readiness(pack: StatePack, facts: Facts, currentRules: Rule[], taxLines: ReturnType<typeof calculateTax>[] = [], combinedTaxes?: ReturnType<typeof combineTaxesWithCoverage>) {
  const coverage = displaysCoverageCauses(pack) ? combinedTaxes ?? combineTaxesWithCoverage(pack, taxLines, facts) : null;
  const kinds = coverage?.coverageGapKinds ?? [];
  // Labels annotate existing readiness gaps; they never change its decisions.
  const taxGaps = taxCoverageGaps(pack, facts, taxLines);
  const gaps = withLocalTopicGaps([...topicGaps(pack, facts), ...taxGaps.map(text => taxGap(pack, kinds, text))], localTopicGaps(pack, facts, currentRules), coverage ? taxGap(pack, kinds, localTopicGapText) : undefined);
  const entriesReady = pack.readiness.every(entry => (entry.status === "ready" || entry.key === "enrichment" && entry.status === "not-applicable") && entry.reviewer && entry.reviewedAt && entry.source);
  const relevantRules = pack.rules.filter(rule => evaluateScope(rule.scope, facts).value !== false);
  const rulesReady = pack.rules.length > 0 && [...new Set(relevantRules.map(rule => rule.ruleId))].every(id => currentRules.some(rule => rule.ruleId === id && rule.status === "Confirmed"));
  return { ready: !pack.fixtureOnly && entriesReady && rulesReady && !gaps.length, fixtureOnly: pack.fixtureOnly, gaps, entries: pack.readiness };
}
export type Proposal = { rule: Rule; explanatoryOnly: boolean; effectiveDateLabel: string; calculation: ReturnType<typeof calculatePeriod> | ReturnType<typeof calculateFee> | ReturnType<typeof calculateTax> | null; notice: string; fixtureOnly: boolean };
export type Evaluation = { proposals: Proposal[]; unknown: { ruleId: string; version: number; missing: string[]; questions: string[] }[]; gaps: StructuredGap[]; conflicts: StructuredGap[]; taxes: ReturnType<typeof combineTaxes> | null; readiness: ReturnType<typeof readiness> | null; notice: string };

// Shared release assembly; stable IDs and immutable versions retain engine semantics.
export function mergeStatePacks(input: StatePack | StatePack[]) {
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
  return { states, versions };
}

// Packs are parsed/validated at the boundary. Runtime status projections/checks
// are supplied separately by the caller; no IO or implicit trust in a file check.
export function createRuleEngine(input: StatePack | StatePack[], checks: RuleCheck[]) {
  const { states, versions } = mergeStatePacks(input);
  return { evaluatePinnedPeriod(pin: RulePin, facts: Facts, asOfDate: string) {
    dateSchema.parse(asOfDate);
    const rule = versions.get(`${pin.ruleId}:${pin.version}`);
    const pack = rule && states.get(rule.scope.state);
    const blocked = (missing: string[] = [], questions: string[] = []) => ({ ok: false as const, code: "ineligible" as const, missing, questions });
    if (!rule || !pack) return { ok: false as const, code: "not_found" as const, missing: [], questions: [] };
    validateFacts(pack, facts);
    const scope = evaluateScope(rule.scope, facts);
    const condition = evaluateCondition(pack, rule.appliesWhen, facts);
    const date = rule.effectiveAt === "as_of" ? asOfDate : (factValue(facts, rule.effectiveAt.eventKey) as { on: string } | undefined)?.on;
    const missing = [...new Set([...scope.missing, ...condition.missing, ...(!date && rule.effectiveAt !== "as_of" ? [rule.effectiveAt.eventKey] : [])])];
    if (scope.value !== true || condition.value !== true || !date) return blocked(missing, missing.map(key => missingQuestion(pack, key)));
    if (rule.effect.kind !== "period" || rule.effectiveFrom === null || rule.effectiveFrom > date || !ruleUsable(rule, date, checks)) return blocked();
    return { ok: true as const, rule, pack, calculation: calculatePeriod(pack, rule.effect, facts) };
  }, evaluateRules(facts: Facts, asOfDate: string): Evaluation {
    dateSchema.parse(asOfDate);
    const state = factValue(facts, "home.state");
    const pack = typeof state === "string" ? states.get(state) : undefined;
    if (!pack) {
      validateFacts({ facts: [] }, facts);
      return { proposals: [], unknown: [], gaps: [...topics.map(topicGap), localGap("Local rule not on file: ask your title company.")], conflicts: [], taxes: null, readiness: null, notice };
    }
    const evaluationFacts = factsWithoutInvalidAllocations(pack, facts);
    validateFacts(pack, evaluationFacts);
    const result: Evaluation = { proposals: [], unknown: [], gaps: topicGaps(pack, facts), conflicts: [], taxes: null, readiness: null, notice };
    const currentRules: Rule[] = [];
    const grouped = new Map<string, Rule[]>();
    for (const rule of pack.rules) grouped.set(rule.ruleId, [...grouped.get(rule.ruleId) ?? [], rule]);
    const roleForKey = (key: string) => pack.facts.find(fact => fact.key === key)?.askRole ?? nationalFacts[key]?.askRole;
    const gapFor = (rule: Rule, text: string, askRole = rule.askRole): StructuredGap => ({ text, ruleId: rule.ruleId, topic: rule.topic, askRole });
    const calculationGap = (rule: Rule, text: string) => {
      // Calculators may retain strings; attach declared input metadata at this boundary.
      const key = [...Object.keys(nationalFacts), ...pack.facts.map(fact => fact.key)].find(key => missingQuestion(pack, key) === text);
      const calculatorRole = rule.effect.kind === "tax" ? "title" : rule.effect.kind === "period" ? "agent" : rule.askRole;
      return gapFor(rule, text, key ? roleForKey(key) ?? calculatorRole : calculatorRole);
    };
    const unknown = (rule: Rule, missing: string[]) => {
      const questions = missing.map(key => missingQuestion(pack, key));
      result.unknown.push({ ruleId: rule.ruleId, version: rule.version, missing, questions });
      result.gaps.push(...questions.map((text, index) => gapFor(rule, text, roleForKey(missing[index]) ?? rule.askRole)));
    };
    for (const group of grouped.values()) {
      // Scope precedes conditions/selection questions. Versions under one ID may
      // change local scope, but unrelated states never create transaction asks.
      const selection = selectRuleVersion(group, facts, asOfDate);
      if (!selection) continue;
      const { reference, date, selected } = selection;
      if (!date) { unknown(reference, reference.effectiveAt === "as_of" ? [] : [reference.effectiveAt.eventKey]); continue; }
      if (!selected) { result.gaps.push(gapFor(reference, `Not on file: ${reference.ruleId} has no effective version for ${date}; ask your ${askRoleLabel(reference.askRole)}.`)); continue; }
      const scope = evaluateScope(selected.scope, facts);
      if (scope.value === false) continue;
      if (scope.value === "unknown") { unknown(selected, scope.missing); continue; }
      const usable = ruleUsable(selected, date, checks);
      const explanatoryOnly = selected.effectiveFrom === null;
      const operativeDateKnown = !explanatoryOnly || !["period", "fee", "tax"].includes(selected.effect.kind);
      if (usable && operativeDateKnown) currentRules.push(selected);
      const condition = evaluateCondition(pack, selected.appliesWhen, evaluationFacts);
      if (condition.value === false) continue;
      if (condition.value === "unknown") { unknown(selected, condition.missing); continue; }
      if (!usable) {
        result.gaps.push(gapFor(selected, `Not on file: ${selected.ruleId} selected version ${selected.version} is expired, stale, retired, or unchecked; ask your ${askRoleLabel(selected.askRole)}.`)); continue;
      }
      if (!operativeDateKnown) { result.gaps.push(gapFor(selected, `Not on file: confirm the source effective date for ${selected.ruleId} with your ${askRoleLabel(selected.askRole)}.`)); continue; }
      const effect = selected.effect;
      const calculation = effect.kind === "period" ? calculatePeriod(pack, effect, evaluationFacts) : effect.kind === "fee" ? calculateFee(pack, effect, evaluationFacts) : effect.kind === "tax" ? calculateTax(pack, effect, facts) : null;
      if (calculation) {
        if ("gaps" in calculation) result.gaps.push(...calculation.gaps.map(text => calculationGap(selected, text)));
        if ("questions" in calculation) result.gaps.push(...calculation.questions.map(text => calculationGap(selected, text)));
      }
      result.proposals.push({ rule: structuredClone(selected), calculation, explanatoryOnly, effectiveDateLabel: selected.effectiveFrom ?? "Not on file", notice, fixtureOnly: pack.fixtureOnly });
    }
    const lines = result.proposals.flatMap(proposal => proposal.calculation && "componentId" in proposal.calculation ? [proposal.calculation] : []);
    const combined = combineTaxesWithCoverage(pack, lines, facts);
    result.taxes = combined.totals;
    result.gaps.push(...result.taxes.gaps.map(text => ({ ...taxGap(pack, combined.coverageGapKinds, text), topic: text === "Local rule not on file: ask your title company." ? null : "taxes" })));
    result.gaps = deduplicateGaps(result.gaps);
    result.gaps = withLocalTopicGaps(result.gaps, localTopicGaps(pack, facts, currentRules));
    result.conflicts = result.taxes.conflicts.map(text => result.gaps.find(gap => gap.text === text)!);
    result.readiness = readiness(pack, facts, currentRules, lines, combined);
    return result;
  } };
}
export function toCoreSource(rule: Rule, pack: StatePack) {
  const citation = rule.citations[0];
  const source = pack.sources.find(source => source.sourceId === citation.sourceId);
  if (!source) throw new Error("Rule source not on file");
  return { source_kind: "state_rule" as const, source_rule_key: rule.ruleId, source_rule_version: String(rule.version), source_url: source.url, source_quote: citation.quote, source_locator: `${citation.locator.section}${citation.locator.page === null ? "" : ` · page ${citation.locator.page}`}` };
}
