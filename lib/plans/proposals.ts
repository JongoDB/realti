import { createHash } from "node:crypto";
import { planCopy } from "../copy/plan";
import { selectRuleVersion } from "../state-rules/selection";
import type { homes, PlanFacts } from "../db/schema";
import { addressKey } from "../jurisdictions/model";
import { createRuleEngine, notice, toCoreSource, type RuleCheck, type StructuredGap } from "../state-rules/evaluate";
import { factValue, missingQuestion } from "../state-rules/conditions";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { askRoleLabel, canonicalJson, coverageCausesSchema, nationalFacts, ruleContentHash, topics, topicPhases, type Facts, type Rule, type StatePack } from "../state-rules/model";
import { propertyZone } from "../state-rules/periods";
import { homesteadPreview, nationalTemplates, templateVerifiedOn } from "./templates";
import type { DateProposal, GeneratedFields, Phase } from "./origins";
import { calculateDateProposal, relevantRuleFacts } from "./date-proposals";

export const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
export const stepTitle = (text: string) => Array.from(text).length <= 200 ? text : Array.from(text).slice(0, 199).join("") + "…";
export const contextKey = (home: typeof homes.$inferSelect | null) => home ? `home:${home.id}:${addressKey(home)}` : "household";
const domain = (role: Rule["askRole"]) => role === "lender" ? "financing" : role === "title" || role === "attorney" ? "title" : role === "inspector" ? "inspection" : role === "insurance" ? "insurance" : "general";
export type Candidate = {
  contextKey: string; originKind: "national" | "rule" | "gap"; semanticKey: string;
  originVersion: string | null; phase: Phase; inputHash: string; generatedFields: GeneratedFields;
  replacesRuleIds: string[];
  materialize: boolean;
  dateProposal: DateProposal | null;
  reviewHash: string;
};
export type GenerationInput = { facts: PlanFacts; home: typeof homes.$inferSelect | null; packs: StatePack[]; checks: RuleCheck[]; privateUse: boolean; now: Date };
function referencedFacts(rule: Rule, facts: Facts, pack: Pick<StatePack, "facts">) {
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
const manualSource: GeneratedFields["source"] = { kind: "manual", url: null, quote: null, locator: null, ruleId: null, ruleVersion: null };

// Pure proposal computation, also used by previews. Imported status/checks are
// inputs, never manufactured from a pack's claimed confirmation.
export function proposePlan(input: GenerationInput) {
  const packs = input.packs.filter(pack => !pack.fixtureOnly);
  const pack = [...packs].sort((a, b) => b.release - a.release)[0];
  const declarations = new Map([...packs].sort((a, b) => a.release - b.release).flatMap(pack => pack.facts).map(fact => [fact.key, fact]));
  const declarationContext = { facts: [...declarations.values()] };
  const facts = toRulesFacts(input.facts, input.home, declarationContext);
  const zone = propertyZone(pack ?? { countyTimeZones: [] }, facts);
  const asOf = new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(input.now);
  const evaluation = createRuleEngine(packs, input.checks).evaluateRules(facts, asOf);
  const permitted = input.privateUse || evaluation.readiness?.ready === true;
  const context = contextKey(input.home);
  const evidence = { context, asOf, packs: packs.map(p => ({ state: p.state, release: p.release, content: hash({
    rules: p.rules.map(rule => ({ content: ruleContentHash(rule), status: rule.status, lastVerifiedAt: rule.lastVerifiedAt })),
    declarations: p.facts, coverage: p.coverage, calendars: p.calendars, countyTimeZones: p.countyTimeZones,
    sources: p.sources.map(source => ({ sourceId: source.sourceId, rights: source.rights, snapshots: source.snapshots.map(snapshot => snapshot.hash) })),
    readiness: p.readiness.map(entry => ({ key: entry.key, status: entry.status, reviewedAt: entry.reviewedAt })),
  }) })), checks: input.checks };
  const candidates: Candidate[] = [];
  const fields = (title: string, reason: string, ownerRole: string, workDomain: string, order: number, askRole: Rule["askRole"] | null, source = manualSource, fullText = title): GeneratedFields => ({ title: stepTitle(title), reason, ownerRole, domain: workDomain, order, askRole, source, fullText, inputReferences: [], asOf, asOfZone: zone ?? "UTC", templateVerifiedOn: null, requiredDocumentCode: null });
  const financing = factValue(facts, "household.financing");
  const financingQuestion = missingQuestion({ facts: [] }, "household.financing");
  for (const template of nationalTemplates) {
    if (template.id === "preapproval" && (financing === undefined || financing === "cash")) continue;
    const generatedFields = { ...fields(template.title, template.reason, template.ownerRole, template.domain, template.order, template.ownerRole === "lender" ? "lender" : null),
      source: { ...manualSource, url: template.url, quote: template.quote }, templateVerifiedOn,
      inputReferences: template.id === "preapproval" ? ["household.financing"] : [],
    };
    const reviewHash = hash({ template });
    candidates.push({ contextKey: "household", originKind: "national", semanticKey: template.id, originVersion: template.version, phase: "pre_offer", inputHash: hash({ template, asOf, facts: template.id === "preapproval" ? facts["household.financing"] : null }), generatedFields: { ...generatedFields, reviewHash }, replacesRuleIds: [], materialize: true, reviewHash, dateProposal: null });
  }
  // The national intake question remains pre-offer even when a later rule has
  // the same missing input. Other causes remain in evaluation.unknown.
  const gaps: StructuredGap[] = [
    ...(financing === undefined ? [{ text: financingQuestion, ruleId: null, topic: null, askRole: "lender" as const }] : []),
    ...evaluation.gaps,
  ];
  for (const proposal of evaluation.proposals) {
    const rule = proposal.rule;
    if (!permitted) {
      gaps.push({ text: `Not on file: ${rule.ruleId} guidance is not ready; ask your ${askRoleLabel(rule.askRole)}.`, ruleId: rule.ruleId, topic: rule.topic, askRole: rule.askRole });
      continue;
    }
    if (rule.effect.kind !== "task" && rule.effect.kind !== "period") continue;
    const sourcePack = packs.find(pack => pack.rules.some(row => row.ruleId === rule.ruleId && row.version === rule.version))!;
    const pin = toCoreSource(rule, sourcePack);
    const relevant = referencedFacts(rule, facts, declarationContext);
    const generatedFields = fields(rule.effect.kind === "task" ? rule.effect.label : rule.statement, rule.reason, rule.askRole, domain(rule.askRole), topics.indexOf(rule.topic), rule.askRole,
      { kind: pin.source_kind, url: pin.source_url, quote: pin.source_quote, locator: pin.source_locator, ruleId: pin.source_rule_key, ruleVersion: pin.source_rule_version }, rule.statement);
    generatedFields.inputReferences = Object.keys(relevant);
    generatedFields.requiredDocumentCode = rule.effect.kind === "task" ? rule.effect.requiredDocumentCode : null;
    const dateKeys = new Set(rule.effect.kind === "period" ? [rule.effect.anchor,
      ...("anchorChoice" in rule.effect ? rule.effect.anchorChoice?.events ?? [] : []),
      ...("offset" in rule.effect && typeof rule.effect.offset.days !== "number" ? [rule.effect.offset.days.fact] : []),
    ] : []);
    const reviewHash = hash({ context, rule: ruleContentHash(rule), status: rule.status,
      checks: input.checks.filter(check => check.ruleId === rule.ruleId && check.version === rule.version),
      // Applicability/selection facts matter; arithmetic anchors and term values
      // live in the independent date proposal, never the material review key.
      facts: Object.fromEntries(Object.entries(relevantRuleFacts({ ...rule, effect: { kind: "task", label: "", requiredDocumentCode: null } }, facts, declarationContext)).filter(([key]) => !dateKeys.has(key))),
    });
    generatedFields.reviewHash = reviewHash;
    const date = rule.effect.kind === "period" ? calculateDateProposal(input, { ruleId: rule.ruleId, version: rule.version }) : null;
    if (date?.eligible) for (const text of date.questions) gaps.push({ text, ruleId: rule.ruleId, topic: rule.topic, askRole: text.includes("time zone") ? "title" : rule.askRole });
    candidates.push({ contextKey: context, originKind: "rule", semanticKey: rule.ruleId, originVersion: String(rule.version), phase: rule.phase,
      inputHash: hash({ ...evidence, rule: ruleContentHash(rule), status: rule.status, facts: relevant }), generatedFields, replacesRuleIds: rule.replacesRuleIds, materialize: Boolean(input.home && factValue(facts, "home.state")), reviewHash, dateProposal: date?.eligible ? date.proposal : null });
  }
  const gapTexts = new Set<string>();
  for (const gap of gaps) {
    if (gapTexts.has(gap.text)) continue;
    gapTexts.add(gap.text);
    const versions = gap.ruleId ? packs.flatMap(pack => pack.rules).filter(rule => rule.ruleId === gap.ruleId) : [];
    const selection = versions.length ? selectRuleVersion(versions, facts, asOf) : null;
    const rule = selection?.selected ?? selection?.reference;
    const phase = rule?.phase ?? topicPhases[gap.topic as keyof typeof topicPhases] ?? "pre_offer";
    const gapFacts = rule && pack ? referencedFacts(rule, facts, declarationContext)
      : gap.text === financingQuestion ? { "household.financing": facts["household.financing"] ?? null }
      : Object.fromEntries(Object.keys(nationalFacts).filter(key => key.startsWith("home.") && !["home.hoa", "home.condo", "home.well", "home.septic", "home.propertyType", "home.units"].includes(key)).sort().map(key => [key, facts[key] ?? null]));
    const coverageCauses = gap.coverageCauses === undefined ? undefined : coverageCausesSchema.parse(gap.coverageCauses);
    const generatedFields = fields(gap.text, planCopy.gapReason(askRoleLabel(gap.askRole), coverageCauses), "buyer", "general", gap.topic ? topics.indexOf(gap.topic as typeof topics[number]) : topics.length, gap.askRole);
    generatedFields.inputReferences = Object.keys(gapFacts);
    const nationalFinancing = gap.text === financingQuestion && financing === undefined;
    const reviewHash = hash({ context: nationalFinancing ? "household" : context, gap, phase });
    candidates.push({ contextKey: nationalFinancing ? "household" : context, originKind: "gap", semanticKey: `gap:${createHash("sha256").update(gap.text).digest("hex")}`, originVersion: null, phase,
      inputHash: hash({ ...(nationalFinancing ? { context: "household", asOf } : evidence), gap, facts: gapFacts }), generatedFields: { ...generatedFields, reviewHash }, replacesRuleIds: [], materialize: nationalFinancing || Boolean(input.home && factValue(facts, "home.state")), reviewHash, dateProposal: null });
  }
  return { candidates, later: [...candidates.filter(candidate => candidate.phase !== "pre_offer"), homesteadPreview], evaluation, asOf, asOfZone: zone ?? "UTC", notice,
    guidance: !input.home || !facts["home.state"] ? planCopy.noLocation : !pack ? planCopy.noGuidance : !permitted ? planCopy.guideNotReady : null };
}
