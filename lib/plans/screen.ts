import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { deals, documents, homes, plans, planStepOrigins, ruleSources, ruleVersionSources, searches, statePackReleases, stateRuleVersions, stepDocuments, steps, type PlanFacts } from "../db/schema";
import { searchAvailable } from "../data-rights/guards";
import { currentMember, effectiveAssignment, planContext, uuidPattern, type Context, type Step } from "../deals/context";
import { documentVisible, stepActionPermission } from "../deals/access";
import { isHousehold, toWorkspaceRole, workspaceRoleLabels, type WorkspaceRole } from "../roles";
import { addressKey, currentJurisdictions } from "../jurisdictions/model";
import { dealCopy } from "../copy/deals";
import { planCopy } from "../copy/plan";
import { cashToCloseCopy } from "../copy/cash-to-close";
import { sourceCheckWindow } from "../state-rules/freshness";
import { readStepCompletionInTransaction } from "./completion";
import { hasBuiltPlan } from "./generation";
import { generationEvidence, privateUseForSearch } from "./evidence";
import { readIntake } from "./model";
import { currentPlanHomeId } from "./context-home";
import { buyerAgreementGuide, presentBuyerAgreement, type BuyerAgreementGuide, type BuyerAgreementView } from "./buyer-agreement";
import { proposePlan, contextKey, type Candidate, type GenerationInput } from "./proposals";
import { readStepDateStates, type StepDateState } from "./date-state";
import { calculateDateProposal } from "./date-proposals";
import type { DomainTx } from "./commands";
import { selectRuleVersion } from "../state-rules/selection";
import { evaluateCondition, evaluateScope } from "../state-rules/conditions";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { askRoleLabel, ruleContentHash, type Rule, type StatePack } from "../state-rules/model";
import { propertyZone } from "../state-rules/periods";
import { replacementGraph } from "./replacement-graph";
import { homesteadPreview } from "./templates";
import { readAssistanceForHome } from "../assistance-programs/read";
import type { AssistanceReferenceView } from "../assistance-programs/types";
import type { RuleSourceView } from "../../components/realti/rule-source";
import type { StepDateView } from "../../components/realti/plan/step-detail";
import type { CompletionView } from "./completion";
import type { DateProposal, Phase } from "./origins";

export type PlanScreenHome = { id: string; address: string | null; addressKey: string };
export type CalendarEvidence = { calendarId: string; version: number; coverageStart: string; coverageEnd: string };
export type PlanScreenOrigin = {
  kind: "national" | "rule" | "gap"; contextKey: string; semanticKey: string;
  phase: Phase; order: number; asOf: string; asOfZone: string;
  templateVerifiedOn: string | null; askRole: string | null; fullText: string; requiredDocumentCode?: string | null;
};
export type PlanScreenRow = {
  id: string; dealId: string | null; title: string; reason: string; domain: string;
  ownerRole: string; assignedUserId: string | null; ownerLabel: string; status: string;
  dueOn: string | null; completedAt: string | null;
  origin: PlanScreenOrigin | null; source: RuleSourceView; date: StepDateView;
  guide: BuyerAgreementGuide;
  reference?: "assistance";
  readOnlyReason: "superseded" | "dismissed" | "earlier" | "inactive_context" | "terminated" | null;
  canChange: boolean; canRemove: boolean; canConfirmDate: boolean;
  orderingGroup: 1 | 2 | 3 | 4 | 5; dueState: "past_due" | "today" | "future" | null;
};
export type PlanPreviewRow = {
  title: string; fullText: string; reason: string; phase: Phase; ownerRole: string | null;
  ownerLabel: string | null; domain: string | null; askRole: string | null; requiredDocumentRole: string | null;
  source: RuleSourceView & { ruleId: string | null; ruleVersion: string | null };
  date: StepDateView; notice: string; asOf: string | null; asOfZone: string | null;
  orderingGroup: 5;
  guide: BuyerAgreementGuide;
  reference?: "assistance";
};
export type PlanPreview = {
  ok: true; built: boolean; steps: PlanPreviewRow[]; later: PlanPreviewRow[];
  guidance: string | null; notice: string; refreshNotice: string | null;
  reviewGaps: string[]; context: { id: string; address: string | null } | null;
};
export type PlanScreenBase = {
  ok: true; searchName: string; context: PlanScreenHome | null; activeHome: PlanScreenHome | null;
  phase: "before_contract" | "under_contract"; built: boolean; revision: number | null;
  household: boolean; canUseHome: boolean; canBuild: boolean; canRefresh: boolean;
  buyerAgreement: BuyerAgreementView;
  assistanceReference: AssistanceReferenceView;
};
export type PlanScreenPreview = PlanScreenBase & { mode: "preview"; preview: PlanPreview };
export type PlanScreenStored = PlanScreenBase & {
  mode: "stored"; household: true;
  groups: { open: PlanScreenRow[]; later: PlanPreviewRow[]; completed: PlanScreenRow[]; earlier: PlanScreenRow[]; afterClosing: PlanScreenRow[] };
  counts: { open: number; later: number; completed: number; earlier: number; afterClosing: number };
  nextUp: PlanScreenRow | null; notice: string; guidance: string | null; reviewGaps: string[];
};
export type PlanScreenFailure = { ok: false; code: "unauthenticated" | "not_found" };
export type PlanScreen = PlanScreenPreview | PlanScreenStored | PlanScreenFailure;
export type PlanStepDetail = PlanScreenFailure | {
  ok: true; mode: "stored"; searchName: string; context: PlanScreenHome | null;
  activeHome: PlanScreenHome | null; phase: "before_contract" | "under_contract";
  row: PlanScreenRow; completion: CompletionView; documents: { title: string | null; available: boolean; metadataOnly: boolean }[]; dateCalendar: CalendarEvidence | null; requiredDocumentRole: string | null;
  buyerAgreement: BuyerAgreementView | null;
  assistanceReference: AssistanceReferenceView | null;
};


type Origin = typeof planStepOrigins.$inferSelect;
type Home = typeof homes.$inferSelect;
type Evidence = Awaited<ReturnType<typeof generationEvidence.load>> & { overduePins: ReadonlySet<string> };
const pinKey = (ruleId: string, version: string | number) => `${ruleId}@${version}`;
const unavailable = (): PlanScreenFailure => ({ ok: false, code: "not_found" });
const homeView = (home: Home | null): PlanScreenHome | null => home ? { id: home.id, address: home.addressLine, addressKey: addressKey(home) } : null;
const label = (role: string) => workspaceRoleLabels[role as WorkspaceRole] ?? role;
const renderState = () => Object.assign(new Set<string>(), { render: true });
const blankDate = (): StepDateView => ({ kind: "none", on: null, zone: null, cutoff: null, computedUtc: null, attribution: null, missing: [], derivation: [] });
function text(value: unknown): string | null { return typeof value === "string" ? value : null; }
function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function conventionView(value: unknown) {
  const convention = record(value), period = record(convention.period);
  return { zone: text(convention.propertyZone), cutoff: text(period.cutoff), computedUtc: text(convention.computedUtc) };
}
function derivation(value: unknown, fromOn: string | null = null, days: number | null = null, basis: string | null = null, includeInputEvidence = true, calendar: CalendarEvidence | null = null): StepDateView["derivation"] {
  const convention = record(value), period = record(convention.period), annual = record(period.annual), offset = record(period.offset);
  if (!Object.keys(convention).length && fromOn === null && days === null && basis === null) return [];
  const inputs = record(convention.inputs), anchor = text(period.anchor), anchorChoice = record(period.anchorChoice);
  const anchorValue = record(record(anchor ? inputs[anchor] : null).value);
  const dayInput = text(record(offset.days).fact), dayValue = dayInput ? record(inputs[dayInput]).value : undefined;
  const actualDays = days ?? (typeof offset.days === "number" ? offset.days : includeInputEvidence && typeof dayValue === "number" ? dayValue : null);
  const absolute = record(convention.absoluteDate);
  const coverage = calendar && calendar.calendarId === period.calendarId && calendar.version === period.calendarVersion ? calendar : null;
  let utcOffset: string | null = null;
  const at = text(convention.computedUtc), zone = text(convention.propertyZone);
  if (at && zone && Number.isFinite(Date.parse(at))) {
    try { utcOffset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date(at)).find(part => part.type === "timeZoneName")?.value ?? null; }
    catch { /* An unknown zone never gets a manufactured offset. */ }
  }
  const rows: StepDateView["derivation"] = [
    { label: "Anchor", value: anchor }, { label: "Anchor selection", value: text(anchorChoice.operator) },
    { label: "Counts from", value: fromOn ?? (includeInputEvidence && !period.anchorChoice ? text(anchorValue.on) : null) },
    { label: "Days", value: actualDays === null ? null : String(actualDays) }, { label: "Day basis", value: basis ?? text(period.count) },
    { label: "Direction", value: text(offset.direction) },
    { label: "Include anchor", value: typeof period.includeAnchor === "boolean" ? String(period.includeAnchor) : null },
    { label: "Calendar", value: text(period.calendarId) }, { label: "Calendar version", value: typeof period.calendarVersion === "number" ? String(period.calendarVersion) : null },
    { label: "Calendar coverage", value: coverage ? `${coverage.coverageStart} – ${coverage.coverageEnd}` : null },
    { label: "Roll", value: text(period.roll) }, { label: "Cutoff", value: text(period.cutoff) },
    { label: "Property zone", value: zone }, { label: "UTC offset", value: utcOffset },
    { label: "Annual month", value: typeof annual.month === "number" ? String(annual.month) : null },
    { label: "Annual day", value: typeof annual.day === "number" ? String(annual.day) : null },
    { label: "Annual first occurrence", value: text(period.firstOccurrence) },
  ];
  if (includeInputEvidence) {
    for (const [key, raw] of Object.entries(inputs)) {
      const input = record(raw), event = record(input.value);
      const knownValue = typeof input.value === "number" ? String(input.value) : text(event.on);
      rows.push({ label: `Input (${key})`, value: knownValue },
        { label: `Input instant (${key})`, value: text(event.at) }, { label: `Input zone (${key})`, value: text(event.zone) },
        { label: `Input provenance (${key})`, value: text(input.provenance) }, { label: `Input as of (${key})`, value: text(input.asOf) });
    }
    rows.push({ label: "Absolute date", value: text(absolute.on) }, { label: "Absolute date provenance", value: text(absolute.provenance) }, { label: "Absolute date as of", value: text(absolute.asOf) });
  }
  return rows;
}

// Pure presentation only: never recalculates a date or invents missing evidence.
export function presentPlanDateProposal(proposal: DateProposal | null, missing: string[] = [], calendar: CalendarEvidence | null = null): StepDateView {
  if (!proposal) return { ...blankDate(), kind: missing.length ? "unresolved" : "none", missing: [...missing] };
  return { ...blankDate(), kind: proposal.on ? "proposed" : "unresolved", on: proposal.on,
    ...conventionView(proposal.convention), missing: [...missing], derivation: derivation(proposal.convention, null, null, null, true, calendar) };
}
function exactCalendar(evidence: Evidence, convention: unknown): CalendarEvidence | null {
  const period = record(record(convention).period);
  const found = evidence.packs.flatMap(pack => pack.calendars).find(calendar => calendar.calendarId === period.calendarId && calendar.version === period.calendarVersion);
  return found ? { calendarId: found.calendarId, version: found.version, coverageStart: found.coverageStart, coverageEnd: found.coverageEnd } : null;
}
function preparedInput(facts: PlanFacts, home: Home | null, evidence: Evidence, privateUse: boolean, now: Date) {
  const state = home ? currentJurisdictions(home).jurisdictionState : null;
  const packs = evidence.packs.filter(pack => pack.state === state);
  const declarations = [...new Map([...packs].sort((a, b) => a.release - b.release).flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const ruleFacts = toRulesFacts(facts, home, { facts: declarations });
  const pack = [...packs].sort((a, b) => b.release - a.release)[0];
  const zone = propertyZone(pack ?? { countyTimeZones: [] }, ruleFacts);
  const asOfZone = zone ?? "UTC";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: asOfZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return { input: { facts, home, packs, checks: evidence.checks, privateUse, now } satisfies GenerationInput, declarations, ruleFacts, zone, today };
}
function pinnedRule(evidence: Evidence, key: string | null, version: string | null): { rule: Rule; pack: StatePack } | null {
  if (!key || !version) return null;
  let found: { rule: Rule; pack: StatePack } | null = null;
  for (const pack of [...evidence.packs].sort((a, b) => a.release - b.release)) {
    const rule = pack.rules.find(rule => rule.ruleId === key && String(rule.version) === version);
    if (rule) found = { rule, pack };
  }
  return found;
}
function sourceView(source: { kind: "manual" | "state_rule" | "document"; url: string | null; quote: string | null; locator: string | null; ruleId: string | null; ruleVersion: string | null }, evidence: Evidence, input: ReturnType<typeof preparedInput>, metadata?: Partial<PlanScreenOrigin>, available = source.url !== null && source.quote !== null): RuleSourceView {
  const pinned = source.kind === "state_rule" ? pinnedRule(evidence, source.ruleId, source.ruleVersion) : null;
  const rule = pinned?.rule;
  const status = rule?.status ?? null;
  const warnings: string[] = [];
  if (source.kind === "state_rule" && !rule) warnings.push("Rule not on file");
  if (status === "needs-re-check") warnings.push("Needs re-check");
  if (status === "retired") warnings.push("Retired rule");
  if (source.kind === "state_rule" && source.ruleId && source.ruleVersion && evidence.overduePins.has(pinKey(source.ruleId, source.ruleVersion))) warnings.push("Source check overdue");
  if (rule && pinned) {
    const versions = evidence.packs.flatMap(pack => pack.rules).filter(candidate => candidate.ruleId === rule.ruleId);
    const selected = selectRuleVersion(versions, input.ruleFacts, input.today)?.selected;
    if (selected && selected.version > rule.version && evaluateScope(selected.scope, input.ruleFacts).value === true && evaluateCondition({ facts: input.declarations }, selected.appliesWhen, input.ruleFacts).value === true) warnings.push("Rule updated");
  }
  return {
    kind: source.kind, pin: source.ruleId && source.ruleVersion ? { ruleId: source.ruleId, ruleVersion: source.ruleVersion } : null,
    // The trusted loader resets imports to AI-drafted before runtime warnings;
    // only its exact-pin reviewer can establish previous confirmation.
    originalStatus: status === "AI-drafted" || status === "Confirmed" ? status : rule ? rule.reviewer ? "Confirmed" : "AI-drafted" : null, status, authorityKind: rule?.authorityKind ?? null,
    checkStatus: rule ? evidence.checks.filter(check => check.ruleId === rule.ruleId && check.version === rule.version && check.contentHash === ruleContentHash(rule)).at(-1)?.result ?? null : null,
    effectiveOn: rule?.effectiveFrom ?? null, verifiedAt: rule?.lastVerifiedAt ?? null,
    inputAsOf: metadata?.asOf ?? null, inputAsOfZone: metadata?.asOfZone ?? null, templateVerifiedOn: metadata?.templateVerifiedOn ?? null,
    available, url: source.url, quote: available ? source.quote : null, locator: available ? source.locator : null,
    warnings, askRole: (metadata?.askRole ?? rule?.askRole) ? askRoleLabel((metadata?.askRole ?? rule!.askRole) as Rule["askRole"]).replaceAll("_", " ") : null,
  };
}
function previewRow(candidate: Candidate, evidence: Evidence, input: ReturnType<typeof preparedInput>, notice: string): PlanPreviewRow {
  const generated = candidate.generatedFields, proposal = candidate.dateProposal;
  const calendar = exactCalendar(evidence, proposal?.convention);
  const date = presentPlanDateProposal(proposal, [], calendar);
  const source = sourceView(generated.source, evidence, input, generated);
  // Previews expose the public rule descriptor, never saved input evidence.
  if (proposal) date.derivation = derivation(proposal.convention, null, null, null, false, calendar);
  return { title: generated.title, fullText: generated.fullText, reason: candidate.originKind === "national" && candidate.semanticKey === "assistance" ? cashToCloseCopy.assistanceReason : generated.reason, phase: candidate.phase, ownerRole: generated.ownerRole, ownerLabel: label(generated.ownerRole), domain: generated.domain,
    askRole: generated.askRole, requiredDocumentRole: generated.requiredDocumentCode ? source.askRole ?? "agent or attorney" : null,
    source: { ...source, ruleId: generated.source.ruleId, ruleVersion: generated.source.ruleVersion },
    date, notice, asOf: generated.asOf, asOfZone: generated.asOfZone, orderingGroup: 5,
    guide: buyerAgreementGuide(candidate, generated.source.kind === "state_rule" ? pinnedRule(evidence, generated.source.ruleId, generated.source.ruleVersion)?.rule : null),
    ...(candidate.originKind === "national" && candidate.semanticKey === "assistance" ? { reference: "assistance" as const } : {}) };
}
function agreementFor(input: ReturnType<typeof preparedInput>, evidence: Evidence, proposal = proposePlan(input.input)): BuyerAgreementView {
  return presentBuyerAgreement(proposal, candidate => sourceView(candidate.generatedFields.source, evidence, input, candidate.generatedFields));
}
function previewResult(input: ReturnType<typeof preparedInput>, evidence: Evidence, built: boolean, agent: boolean, proposal: ReturnType<typeof proposePlan>): PlanPreview {
  const map = (candidate: Candidate) => previewRow(candidate, evidence, input, proposal.notice);
  const later: PlanPreviewRow = { ...homesteadPreview, fullText: homesteadPreview.title, ownerRole: null, ownerLabel: null, domain: null, askRole: null, requiredDocumentRole: null,
    source: { ...sourceView({ kind: "manual", url: null, quote: null, locator: null, ruleId: null, ruleVersion: null }, evidence, input), ruleId: null, ruleVersion: null },
    date: blankDate(), notice: proposal.notice, asOf: null, asOfZone: null, orderingGroup: 5, guide: null };
  // This is the canonical proposal computation and identity-free allowlist used
  // by readPlanPreview, enriched only with display-safe source/date metadata.
  return { ok: true, built, steps: proposal.candidates.filter(candidate => candidate.phase === "pre_offer").map(map), later: [...proposal.candidates.filter(candidate => candidate.phase !== "pre_offer").map(map), later],
    guidance: proposal.guidance, notice: proposal.notice, refreshNotice: agent ? planCopy.householdRefresh : null,
    reviewGaps: replacementGraph(proposal.candidates).gaps.length ? [planCopy.ambiguousReplacement] : [], context: input.input.home ? { id: input.input.home.id, address: input.input.home.addressLine } : null };
}
function originView(origin: Origin): PlanScreenOrigin {
  const g = origin.generatedFields;
  return { kind: origin.originKind, contextKey: origin.contextKey, semanticKey: origin.semanticKey, phase: origin.phase, order: g.order, asOf: g.asOf, asOfZone: g.asOfZone, templateVerifiedOn: g.templateVerifiedOn, askRole: g.askRole, fullText: g.fullText, requiredDocumentCode: g.requiredDocumentCode ?? null };
}
function readOnlyReason(origin: Origin | undefined, activeContext: string, terminated: boolean): PlanScreenRow["readOnlyReason"] {
  if (terminated) return "terminated";
  if (!origin) return null;
  if (origin.supersededAt) return "superseded";
  if (origin.dismissedAt) return "dismissed";
  if (origin.earlierAt) return "earlier";
  return origin.contextKey !== "household" && origin.contextKey !== activeContext ? "inactive_context" : null;
}
function currentDateProposal(step: Step, origin: Origin | undefined, input: ReturnType<typeof preparedInput>) {
  if (!origin || origin.originKind !== "rule" || step.dealId !== null || step.sourceKind !== "state_rule"
    || step.sourceRuleKey !== origin.semanticKey || step.sourceRuleVersion !== origin.originVersion
    || origin.contextKey !== contextKey(input.input.home) || !/^[1-9]\d*$/.test(step.sourceRuleVersion ?? "")) return null;
  const version = Number(step.sourceRuleVersion);
  return Number.isSafeInteger(version) ? calculateDateProposal(input.input, { ruleId: origin.semanticKey, version }) : null;
}
function dateView(step: Step, state: StepDateState, origin: Origin | undefined, input: ReturnType<typeof preparedInput>, ctx: Context, calculated: ReturnType<typeof currentDateProposal>, evidence: Evidence) {
  const date = blankDate();
  date.zone = input.zone;
  if (state.kind !== "none") {
    date.kind = state.kind; date.on = state.on;
    if (state.kind === "manual" || state.kind === "confirmed") {
      const actorId = state.kind === "manual" ? state.setByUserId : state.confirmedByUserId;
      date.attribution = { actor: actorId ? ctx.people.get(actorId)?.name ?? "Member" : "Former member", at: state.kind === "manual" ? state.setAt : state.confirmedAt };
    }
    if (state.kind === "confirmed") {
      Object.assign(date, conventionView(step.countingConvention));
      date.derivation = derivation(step.countingConvention, step.countsFromOn, step.periodDays, step.dayBasis, true, exactCalendar(evidence, step.countingConvention));
    }
    return date;
  }
  if (calculated) {
    if (calculated.eligible) {
      Object.assign(date, presentPlanDateProposal(calculated.proposal, calculated.questions, exactCalendar(evidence, calculated.proposal.convention)));
    } else if (origin?.dateProposal) {
      date.kind = "unresolved";
      date.missing = calculated.questions;
    }
  }
  return date;
}
function order(row: PlanScreenRow, input: ReturnType<typeof preparedInput>, now: Date) {
  if (row.origin?.kind === "gap") return;
  if (row.date.kind === "confirmed" || row.date.kind === "manual") {
    const on = row.dueOn;
    if (on) {
      const past = row.date.computedUtc ? Date.parse(row.date.computedUtc) < now.getTime() : on < input.today;
      row.orderingGroup = past ? 1 : on <= input.today ? 2 : 3;
      row.dueState = past ? "past_due" : on === input.today ? "today" : "future";
    }
  } else if (["legacy", "unresolved", "proposed"].includes(row.date.kind)) row.orderingGroup = 4;
}
const phaseOrder: Record<Phase, number> = { pre_offer: 0, under_contract: 1, closing: 2, post_close: 3 };
function compareRows(a: PlanScreenRow, b: PlanScreenRow) {
  const sameGroup = a.orderingGroup === b.orderingGroup;
  const legacyFirst = sameGroup && a.orderingGroup === 4 ? Number(b.date.kind === "legacy") - Number(a.date.kind === "legacy") : 0;
  const dated = sameGroup && (a.orderingGroup <= 3 || a.orderingGroup === 4 && a.date.kind === "legacy" && b.date.kind === "legacy")
    ? (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") : 0;
  return a.orderingGroup - b.orderingGroup || legacyFirst || dated
    || (a.origin ? phaseOrder[a.origin.phase] : 4) - (b.origin ? phaseOrder[b.origin.phase] : 4)
    || Number(a.origin?.kind !== "national") - Number(b.origin?.kind !== "national")
    || (a.origin?.order ?? 999) - (b.origin?.order ?? 999)
    || (a.origin?.semanticKey ?? "").localeCompare(b.origin?.semanticKey ?? "") || a.id.localeCompare(b.id);
}
function laterRow(row: PlanScreenRow, notice: string): PlanPreviewRow {
  return { title: row.title, fullText: row.origin?.fullText ?? row.title, reason: row.reason, phase: row.origin?.phase ?? "post_close", ownerRole: row.ownerRole, ownerLabel: row.ownerLabel, domain: row.domain,
    askRole: row.origin?.askRole ?? null, requiredDocumentRole: row.origin?.requiredDocumentCode ? row.source.askRole ?? "agent or attorney" : null,
    source: { ...row.source, ruleId: row.source.pin?.ruleId ?? null, ruleVersion: row.source.pin?.ruleVersion ?? null },
    date: row.date, notice, asOf: row.origin?.asOf ?? null, asOfZone: row.origin?.asOfZone ?? null, orderingGroup: 5, guide: row.guide,
    ...(row.reference ? { reference: row.reference } : {}) };
}

export function chooseNextPlanStep(open: readonly PlanScreenRow[], afterClosing: readonly PlanScreenRow[]): PlanScreenRow | null {
  return (open.length ? open : afterClosing).find(row => row.canChange) ?? null;
}

type Snapshot = { screen: PlanScreen; rows: Map<string, PlanScreenRow>; dateCalendar?: CalendarEvidence | null; detailAgreement?: BuyerAgreementView | null; detailGuideContext?: PlanScreenHome | null };
async function authorization(tx: DomainTx, actor: string | null, searchId: string, householdOnly = false) {
  if (!actor) return { ok: false as const, code: "unauthenticated" as const };
  if (!uuidPattern.test(searchId) || !await searchAvailable(tx, searchId)) return unavailable();
  const member = await currentMember(tx, searchId, actor), role = member ? toWorkspaceRole(member.role) : null;
  if (!role || role === "family" || (householdOnly && !isHousehold(role))) return unavailable();
  return { ok: true as const, actor, role };
}
async function snapshot(tx: DomainTx, actor: string | null, searchId: string, requestedHomeId?: string | null, detailStepId?: string): Promise<Snapshot> {
  const auth = await authorization(tx, actor, searchId, !!detailStepId), rows = new Map<string, PlanScreenRow>();
  if (!auth.ok) return { screen: auth, rows };
  if (requestedHomeId != null && !uuidPattern.test(requestedHomeId)) return { screen: unavailable(), rows };
  const [search] = await tx.select({ name: searches.name }).from(searches).where(and(eq(searches.id, searchId), isNull(searches.deletionRequestId)));
  if (!search) return { screen: unavailable(), rows };
  const [plan] = await tx.select().from(plans).where(eq(plans.searchId, searchId));
  const savedHomes = await tx.select().from(homes).where(eq(homes.searchId, searchId));
  const dealRows = plan ? await tx.select().from(deals).where(eq(deals.planId, plan.id)) : [];
  const activeDeal = dealRows.find(deal => deal.status === "under_contract");
  const activeId = currentPlanHomeId({ plan: { facts: plan?.facts ?? {} }, dealRows });
  const activeHome = savedHomes.find(home => home.id === activeId) ?? null;
  const home = requestedHomeId === undefined ? activeHome : savedHomes.find(home => home.id === requestedHomeId) ?? null;
  if (requestedHomeId && !home) return { screen: unavailable(), rows };
  const differentHome = requestedHomeId !== undefined && requestedHomeId !== activeId;
  const household = isHousehold(auth.role), built = plan ? await hasBuiltPlan(tx, plan.id) : false;
  const pinnedStates = household && plan ? await tx.selectDistinct({ state: statePackReleases.state }).from(steps)
    .innerJoin(stateRuleVersions, and(eq(stateRuleVersions.ruleId, steps.sourceRuleKey), eq(sql`${stateRuleVersions.version}::text`, steps.sourceRuleVersion)))
    .innerJoin(statePackReleases, eq(statePackReleases.id, stateRuleVersions.packId))
    .where(and(eq(steps.planId, plan.id), eq(steps.sourceKind, "state_rule"))) : [];
  // Historical geography retrieves immutable source metadata only. Current
  // applicability facts still go exclusively through currentJurisdictions.
  const states = [...new Set([...savedHomes.flatMap(saved => [currentJurisdictions(saved).jurisdictionState, saved.jurisdictionState]), ...pinnedStates.map(pin => pin.state)]
    .filter((state): state is string => typeof state === "string" && /^[A-Z]{2}$/.test(state)))];
  const now = new Date();
  const sourceWindows = await tx.select({ ruleId: ruleVersionSources.ruleId, version: ruleVersionSources.version,
    intervalDays: ruleSources.intervalDays, lastSuccessAt: ruleSources.lastSuccessAt, nextDueAt: ruleSources.nextDueAt }).from(ruleVersionSources)
    .innerJoin(ruleSources, eq(ruleSources.sourceId, ruleVersionSources.sourceId));
  const overdue = sourceWindows.filter(source => sourceCheckWindow(source, now).overdue);
  const loaded = await Promise.all((states.length ? states : [null]).map(state => generationEvidence.load(tx, state)));
  const packs = new Map<string, StatePack>(), checks = new Map<string, Evidence["checks"][number]>();
  for (const batch of loaded) {
    for (const pack of batch.packs) packs.set(`${pack.state}@${pack.release}`, pack);
    for (const check of batch.checks) checks.set(`${pinKey(check.ruleId, check.version)}@${check.contentHash}`, check);
  }
  const evidence: Evidence = { packs: [...packs.values()], checks: [...checks.values()], overduePins: new Set(overdue.map(pin => pinKey(pin.ruleId, pin.version))) };
  const privateUse = await privateUseForSearch(tx, searchId);
  const input = preparedInput(plan?.facts ?? {}, home, evidence, privateUse, now);
  const proposal = proposePlan(input.input);
  const preview = previewResult(input, evidence, built, !household, proposal);
  const buyerAgreement = agreementFor(input, evidence, proposal);
  const assistanceReference = await readAssistanceForHome(tx, home, now);
  const base: PlanScreenBase = { ok: true, searchName: search.name, context: homeView(home), activeHome: homeView(activeHome), phase: activeDeal ? "under_contract" : "before_contract", built,
    revision: household ? readIntake(plan?.facts ?? {}).revision : null, household,
    canUseHome: household && !!home && (!activeDeal || activeDeal.homeId === home.id) && (differentHome || !built),
    canBuild: household && !built && !differentHome, canRefresh: household && built && !differentHome, buyerAgreement, assistanceReference };
  if (!household || differentHome || !plan || (!built && !detailStepId)) return { screen: { ...base, mode: "preview", preview }, rows };
  if (auth.role !== "buyer" && auth.role !== "partner") return { screen: unavailable(), rows };
  const ctx = await planContext(tx, auth.actor, searchId, null, renderState(), true);
  if (!ctx.ok) return { screen: unavailable(), rows };
  const [stepRows, origins, docs] = await Promise.all([
    tx.select().from(steps).where(and(eq(steps.planId, plan.id), detailStepId ? eq(steps.id, detailStepId) : undefined)),
    tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, plan.id)),
    tx.select().from(documents).where(eq(documents.planId, plan.id)),
  ]);
  const dates = await readStepDateStates(tx, ctx, stepRows);
  const originsById = new Map(origins.map(origin => [origin.stepId, origin])), docsById = new Map(docs.map(doc => [doc.id, doc]));
  const inputs = new Map<string, ReturnType<typeof preparedInput>>();
  inputs.set(contextKey(home), input);
  const activeContext = contextKey(activeHome);
  const groups: PlanScreenStored["groups"] = { open: [], later: [...preview.later], completed: [], earlier: [], afterClosing: [] };
  let dateCalendar: CalendarEvidence | null = null;
  let detailAgreement: BuyerAgreementView | null = null;
  let detailGuideContext: PlanScreenHome | null = null;
  for (const step of stepRows) {
    const origin = originsById.get(step.id), deal = ctx.dealRows.find(deal => deal.id === step.dealId);
    if (step.dealId && !deal) continue;
    const stepCtx: Context = deal ? { ...ctx, deal } : { ...ctx, role: auth.role, deal: undefined, participant: undefined };
    const originHome = origin && origin.contextKey !== "household" ? savedHomes.find(candidate => contextKey(candidate) === origin.contextKey) ?? null : home;
    const key = contextKey(originHome);
    let currentInput = inputs.get(key);
    if (!currentInput) { currentInput = preparedInput(plan.facts, originHome, evidence, privateUse, now); inputs.set(key, currentInput); }
    const doc = step.sourceDocumentId ? docsById.get(step.sourceDocumentId) : undefined;
    const available = step.sourceKind === "document" ? !!doc && await documentVisible(tx, stepCtx, doc) : step.sourceUrl !== null && step.sourceQuote !== null;
    const assignment = await effectiveAssignment(tx, stepCtx, step);
    const permission = await stepActionPermission(tx, stepCtx, step, "complete", assignment);
    const readOnly = readOnlyReason(origin, activeContext, deal?.status === "terminated");
    const calculated = currentDateProposal(step, origin, currentInput);
    if (step.id === detailStepId && calculated?.eligible) dateCalendar = exactCalendar(evidence, calculated.proposal.convention);
    const date = dateView(step, dates.get(step.id) ?? { kind: "none" }, origin, currentInput, ctx, calculated, evidence);
    const source = sourceView({ kind: step.sourceKind as RuleSourceView["kind"], url: step.sourceUrl, quote: step.sourceQuote, locator: step.sourceLocator, ruleId: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion }, evidence, currentInput, origin?.generatedFields, available);
    const guide = buyerAgreementGuide(origin, step.sourceKind === "state_rule" ? pinnedRule(evidence, step.sourceRuleKey, step.sourceRuleVersion)?.rule : null);
    if (step.id === detailStepId && guide) {
      const scopedHome = deal ? savedHomes.find(candidate => candidate.id === deal.homeId) ?? null : null;
      if (deal) detailGuideContext = homeView(scopedHome);
      const dealHome = !origin && deal && scopedHome && addressKey(scopedHome) === addressKey(deal.homeSnapshot) ? scopedHome : null;
      const guideInput = !origin && deal ? preparedInput(plan.facts, dealHome, evidence, privateUse, now) : currentInput;
      detailAgreement = guideInput === input ? buyerAgreement : agreementFor(guideInput, evidence);
    }
    if (!available) source.warnings.push(step.sourceKind === "manual" ? dealCopy.sourceNotOnFile : dealCopy.sourceUnavailable);
    const referenceReason = origin?.originKind === "national" && origin.semanticKey === "assistance" && step.reason === origin.generatedFields.reason ? cashToCloseCopy.assistanceReason : step.reason;
    const row: PlanScreenRow = { id: step.id, dealId: step.dealId, title: step.title, reason: referenceReason, domain: step.domain, ownerRole: step.ownerRole, assignedUserId: assignment,
      ownerLabel: assignment ? ctx.people.get(assignment)?.name ?? label(step.ownerRole) : label(step.ownerRole), status: step.status, dueOn: step.dueOn, completedAt: step.completedAt?.toISOString() ?? null,
      origin: origin ? originView(origin) : null, source, date, guide, readOnlyReason: readOnly, canChange: permission.ok && readOnly === null,
      canRemove: !!origin && readOnly === null, canConfirmDate: readOnly === null && calculated?.eligible === true && calculated.proposal.on !== null, orderingGroup: 5, dueState: null,
      ...(origin?.originKind === "national" && origin.semanticKey === "assistance" ? { reference: "assistance" as const } : {}) };
    order(row, currentInput, now); rows.set(row.id, row);
    if (readOnly) groups.earlier.push(row);
    else if (row.status === "done") groups.completed.push(row);
    else if (deal?.status === "closed") groups.afterClosing.push(row);
    else if (row.origin?.phase === "post_close") groups.later.push(laterRow(row, preview.notice));
    else groups.open.push(row);
  }
  groups.open.sort((a, b) => Number(b.dealId === activeDeal?.id) - Number(a.dealId === activeDeal?.id) || compareRows(a, b));
  groups.afterClosing.sort(compareRows); groups.earlier.sort(compareRows);
  groups.completed.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "") || a.id.localeCompare(b.id));
  return { screen: { ...base, mode: "stored", household: true, groups, counts: { open: groups.open.length, later: groups.later.length, completed: groups.completed.length, earlier: groups.earlier.length, afterClosing: groups.afterClosing.length },
    nextUp: chooseNextPlanStep(groups.open, groups.afterClosing), notice: preview.notice, guidance: preview.guidance, reviewGaps: preview.reviewGaps }, rows, dateCalendar, detailAgreement, detailGuideContext };
}

export async function readPlanScreen(actor: string | null, searchId: string, homeId?: string | null): Promise<PlanScreen> {
  return getDb().transaction(async tx => (await snapshot(tx, actor, searchId, homeId)).screen, { isolationLevel: "repeatable read", accessMode: "read only" });
}
export async function readPlanStepDetail(actor: string | null, searchId: string, stepId: string): Promise<PlanStepDetail> {
  return getDb().transaction(async tx => {
    const access = await authorization(tx, actor, searchId, true);
    if (!access.ok) return access;
    const completion = await readStepCompletionInTransaction(tx, actor, searchId, stepId);
    if (!completion.ok) return unavailable();
    const found = await snapshot(tx, actor, searchId, undefined, stepId), row = found.rows.get(stepId);
    if (!found.screen.ok || found.screen.mode !== "stored" || !row) return unavailable();
    const attached = await tx.select({ doc: documents }).from(stepDocuments).innerJoin(documents, eq(documents.id, stepDocuments.documentId)).where(eq(stepDocuments.stepId, stepId));
    const ctx = await planContext(tx, actor, searchId, row.dealId, renderState(), true);
    if (!ctx.ok) return unavailable();
    const visible: { title: string | null; available: boolean; metadataOnly: boolean }[] = [];
    const requiredCode = row.origin?.requiredDocumentCode;
    for (const { doc } of attached) {
      const allowed = await documentVisible(tx, ctx, doc);
      visible.push({ title: allowed ? doc.title : null, available: allowed, metadataOnly: !(allowed && doc.storageRef) });
    }
    const requiredDocumentRole = requiredCode ? row.source.askRole ?? "agent or attorney" : null;
    return { ok: true, mode: "stored", searchName: found.screen.searchName, context: row.guide && row.dealId ? found.detailGuideContext ?? null : found.screen.context, activeHome: found.screen.activeHome, phase: found.screen.phase, row, completion: completion.view, documents: visible, dateCalendar: found.dateCalendar ?? null, requiredDocumentRole,
      buyerAgreement: row.guide ? found.detailAgreement ?? { stateRuleOnFile: false, stateTasks: [] } : null,
      assistanceReference: row.reference === "assistance" ? found.screen.assistanceReference : null };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
