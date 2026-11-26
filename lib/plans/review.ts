import "server-only";
import { captureBarrier, journalChange } from "../notifications/capture";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { planEvents, plans, planStepOrigins, steps } from "../db/schema";
import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { currentMember, effectiveAssignment, planContext, uuidPattern, type Context, type Step, type StaleSearches } from "../deals/context";
import { projectStep, stepAccess, stepActionPermission, stepWriteAccess } from "../deals/access";
import { isHousehold, toWorkspaceRole } from "../roles";
import { logEvent } from "../log";
import { currentStepVersion } from "../steps/events";
import { planCopy } from "../copy/plan";
import { countingConventionSchema, type CountingConvention } from "../state-rules/periods";
import { eventSchema } from "../state-rules/model";
import { ruleUsable } from "../state-rules/evaluate";
import { evaluateCondition, evaluateScope, factValue } from "../state-rules/conditions";
import { selectRuleVersion } from "../state-rules/selection";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { factsWithoutInvalidAllocations } from "../state-rules/taxes";
import type { DomainTx } from "./commands";
import { readGenerationInput } from "./evidence";
import { readStepDateStates, type StepDateState } from "./date-state";
import { dateReviewHash } from "./date-proposals";
import { intakeSchema, type PlanChangeResult, type PlanCommand } from "./model";
import type { DateProposal, GeneratedFields } from "./origins";
import { contextKey, hash, proposePlan, type Candidate, type GenerationInput } from "./proposals";
import { candidateIdentity, replacementGraph, type ReplacementGap } from "./replacement-graph";

export type ReviewCode = "unauthenticated" | "not_found" | "forbidden" | "validation"
  | "illegal_transition" | "generated_step_requires_removal" | "step_read_only"
  | "intake_unreadable" | "stale_review" | "stale_step";
type Failure = { ok: false; code: ReviewCode };
const fail = <C extends ReviewCode>(code: C): { ok: false; code: C } => ({ ok: false, code });
type Origin = typeof planStepOrigins.$inferSelect;
type Success = PlanChangeResult & { notices?: string[] };
const adoptable = ["title", "reason", "domain", "ownerRole", "assignedUserId"] as const;
const selections = {
  adoptFields: z.array(z.enum(adoptable)).max(adoptable.length).optional(),
  assignedUserId: z.string().min(1).max(200).nullable().optional(),
  dropManualDate: z.boolean().optional(),
};
const identitySchema = z.object({ mutationId: z.uuid() });
const reviewChoices = ["keep", "replace", "earlier", "keep_date"] as const;
const reviewSchema = z.strictObject({ mutationId: z.uuid(), expectedReviewHash: z.string().regex(/^[a-f0-9]{64}$/), choice: z.enum(reviewChoices), ...selections });
const adoptionSchema = z.strictObject({ mutationId: z.uuid(), contextKey: z.string().min(1).max(200), semanticKey: z.string().min(1).max(200), expectedReviewHash: z.string().regex(/^[a-f0-9]{64}$/), ...selections });
const keepProposalSchema = adoptionSchema.omit({ adoptFields: true, assignedUserId: true, dropManualDate: true });
const removeSchema = z.strictObject({ mutationId: z.uuid(), expectedVersion: z.string().min(1).max(4096) });
type Selections = z.infer<typeof adoptionSchema>;
type MergeOptions = Pick<Selections, "adoptFields" | "assignedUserId" | "dropManualDate">;
const renderState = (): StaleSearches => Object.assign(new Set<string>(), { render: true });

// Reads share one read-only snapshot. Writes acquire the fence and Plan lock
// before receipt lookup, without provisioning legacy Plans or repairing people.
async function authorizedContext(tx: DomainTx, actor: string | null, searchId: string, write: boolean): Promise<Failure | { ok: true; ctx: Context | null }> {
  if (!actor) return fail("unauthenticated");
  if (!uuidPattern.test(searchId)) return fail("not_found");
  if (!(write ? await lockSearchFence(tx, actor, searchId) : await searchAvailable(tx, searchId))) return fail("not_found");
  const member = await currentMember(tx, searchId, actor);
  const role = member ? toWorkspaceRole(member.role) : null;
  if (!role || role === "family") return fail("not_found");
  if (!isHousehold(role)) return fail("forbidden");
  const query = tx.select({ id: plans.id }).from(plans).where(eq(plans.searchId, searchId));
  const [plan] = write ? await query.for("update") : await query;
  if (!plan) return { ok: true, ctx: null };
  const ctx = await planContext(tx, actor, searchId, null, renderState(), true);
  if (!ctx.ok) return ctx;
  if (!isHousehold(ctx.role)) return fail("forbidden");
  return { ok: true, ctx };
}

type DateView = { kind: StepDateState["kind"] | "proposed" | "unresolved"; on?: string | null; at?: string; by?: string; zone?: string | null; cutoff?: string | null; computedUtc?: string | null; derivation?: CountingConvention | null };
type ReviewFields = {
  title: string; reason: string; domain: string; ownerRole: string; assignedUserId: string | null;
  source: { kind: string; ruleId: string | null; ruleVersion: string | null; url: string | null; quote: string | null; locator: string | null; available: boolean; notice: string | null };
  date: DateView;
};
export type PlanChange = {
  stepId: string; expectedReviewHash: string; causes: string[]; choices: ("keep" | "replace" | "earlier" | "confirm_date" | "keep_date")[];
  old: ReviewFields; proposed: ReviewFields | null; preservedFields: string[]; notices: string[];
  existingSuccessor?: { stepId: string; requiresReview: boolean };
};
export type PlanProposal = Omit<PlanChange, "choices"> & { choices: ("adopt" | "keep_earlier")[]; contextKey: string; semanticKey: string; comparisonOnly: true };
type ReviewGap = (ReplacementGap & { text: string }) | { code: "guidance"; text: string };
export type PlanChangesView = { ok: true; changes: PlanChange[]; proposals: PlanProposal[]; gaps: ReviewGap[]; warnings: string[] };
const emptyView = (): PlanChangesView => ({ ok: true, changes: [], proposals: [], gaps: [], warnings: [] });
type Pending = { step: Step; origin: Origin; candidate: Candidate | null; comparisonHash: string; expectedReviewHash: string; causes: string[]; state: StepDateState; existingSuccessor?: PlanChange["existingSuccessor"] };

function materialFields(fields: GeneratedFields) {
  return { title: fields.title, reason: fields.reason, domain: fields.domain, ownerRole: fields.ownerRole, source: fields.source, fullText: fields.fullText, askRole: fields.askRole, requiredDocumentCode: fields.requiredDocumentCode };
}
function materialChanged(origin: Origin, candidate: Candidate) {
  return origin.generatedFields.reviewHash !== undefined
    ? origin.generatedFields.reviewHash !== candidate.reviewHash
    : hash(materialFields(origin.generatedFields)) !== hash(materialFields(candidate.generatedFields)) || origin.originVersion !== candidate.originVersion;
}
function sourceMatchesOrigin(origin: Origin, step: Step) {
  const source = origin.generatedFields.source;
  return step.sourceKind === source.kind && step.sourceRuleKey === source.ruleId && step.sourceRuleVersion === source.ruleVersion
    && step.sourceUrl === source.url && step.sourceQuote === source.quote && step.sourceLocator === source.locator && step.sourceDocumentId === null;
}
function unchangedMaterialPin(origin: Origin, step: Step, candidate: Candidate) {
  return origin.originKind === "rule" && candidate.originKind === "rule"
    && origin.contextKey === candidate.contextKey && origin.semanticKey === candidate.semanticKey && origin.originVersion === candidate.originVersion
    && !materialChanged(origin, candidate) && hash(materialFields(origin.generatedFields)) === hash(materialFields(candidate.generatedFields))
    && sourceMatchesOrigin(origin, step);
}

// Confirmation checks current evidence independently of Keep's prompt suppression.
// Household wording and ownership edits are compatible; a different source is not.
export async function dateReconfirmationAllowed(tx: DomainTx, ctx: Context, step: Step): Promise<boolean> {
  if (!isHousehold(ctx.role) || step.planId !== ctx.plan.id || step.dealId !== null) return false;
  if (ctx.plan.facts.intake !== undefined && !intakeSchema.safeParse(ctx.plan.facts.intake).success) return false;
  const [origin] = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id)));
  if (!origin || origin.supersededAt || origin.earlierAt || origin.dismissedAt) return false;
  const input = await readGenerationInput(tx, ctx);
  if (origin.contextKey !== "household" && origin.contextKey !== contextKey(input.home)) return false;
  const proposal = proposePlan(input), graph = replacementGraph(proposal.candidates);
  if (graph.blocked.has(candidateIdentity(origin)) || graph.gaps.some(gap => gap.contextKey === origin.contextKey && gap.predecessorKeys.includes(origin.semanticKey))) return false;
  const applicable = proposal.candidates.filter(candidate => candidate.materialize && candidate.phase === "pre_offer" && candidate.originKind === "rule" && candidate.contextKey === origin.contextKey);
  if (applicable.some(candidate => candidate.replacesRuleIds.includes(origin.semanticKey))) return false;
  const sameKey = applicable.filter(candidate => candidate.semanticKey === origin.semanticKey);
  return sameKey.length === 1 && unchangedMaterialPin(origin, step, sameKey[0]);
}
function acceptedDate(origin: Origin, step: Step): DateProposal | null {
  if (origin.dateProposal?.on === step.dueOn) return origin.dateProposal;
  // Old accepted-date fixtures and legacy receipts can precede origin storage.
  return step.countingConvention && step.dueOn ? { on: step.dueOn, convention: step.countingConvention as DateProposal["convention"], inputHash: "", ruleVersion: step.sourceRuleVersion ?? "" } : null;
}
function dateChanged(origin: Origin, step: Step, state: StepDateState, candidate: Candidate) {
  return state.kind === "confirmed" && dateReviewHash(acceptedDate(origin, step)) !== dateReviewHash(candidate.dateProposal);
}
function reusableSuccessor(origin: Origin, step: Step | undefined, candidate: Candidate, state: StepDateState | undefined) {
  return !!step && !!state && step.planId === origin.planId && step.dealId === null && sourceMatchesOrigin(origin, step)
    && !materialChanged(origin, candidate) && hash(materialFields(origin.generatedFields)) === hash(materialFields(candidate.generatedFields))
    && !dateChanged(origin, step, state, candidate);
}
function comparisonHash(origin: Origin, state: StepDateState, candidate: Candidate | null, sourceRevision: number | null, applicableAgain: boolean, successorHash: string | null) {
  return hash({ context: origin.contextKey, predecessor: origin.semanticKey, proposed: candidate?.reviewHash ?? "inapplicable", date: state.kind === "confirmed" ? dateReviewHash(candidate?.dateProposal ?? null) : null,
    ...(sourceRevision === null ? {} : { sourceRevision }), ...(applicableAgain ? { applicableAgain: true } : {}), ...(successorHash === null ? {} : { successorHash }) });
}
function sanitizedConvention(value: unknown): CountingConvention | null {
  const parsed = countingConventionSchema.safeParse(value);
  if (!parsed.success) return null;
  const convention = parsed.data, period = convention.period;
  const eventKeys = new Set([period.anchor, ...("anchorChoice" in period ? period.anchorChoice?.events ?? [] : [])]);
  const dayKey = "offset" in period && typeof period.offset.days !== "number" ? period.offset.days.fact : null;
  // Only arithmetic inputs belong in this household comparison. Strip unrelated
  // answers, and validate event values so recorder metadata cannot enter the DTO.
  const inputs = Object.fromEntries(Object.entries(convention.inputs).filter(([key, fact]) => eventKeys.has(key)
    ? eventSchema.safeParse(fact.value).success
    : key === dayKey && typeof fact.value === "number" && Number.isInteger(fact.value) && fact.value >= 0 && fact.value <= 3660));
  return { ...convention, inputs };
}
function oldDateView(ctx: Context, step: Step, state: StepDateState): DateView {
  if (state.kind === "none" || state.kind === "legacy") return state;
  const person = state.kind === "manual" ? state.setByUserId : state.confirmedByUserId;
  return { kind: state.kind, on: state.on, at: state.kind === "manual" ? state.setAt : state.confirmedAt, by: person ? ctx.people.get(person)?.name ?? "Member" : "Former member",
    ...(state.kind === "confirmed" ? { derivation: sanitizedConvention(step.countingConvention) } : {}) };
}
function proposedDateView(candidate: Candidate): DateView {
  const proposal = candidate.dateProposal;
  return proposal ? { kind: proposal.on ? "proposed" : "unresolved", on: proposal.on, zone: proposal.convention.propertyZone, cutoff: proposal.convention.period.cutoff, computedUtc: proposal.convention.computedUtc, derivation: sanitizedConvention(proposal.convention) } : { kind: "none" };
}
async function oldFields(tx: DomainTx, ctx: Context, step: Step, state: StepDateState): Promise<ReviewFields> {
  const visible = await projectStep(tx, ctx, step);
  return { title: step.title, reason: step.reason, domain: step.domain, ownerRole: step.ownerRole, assignedUserId: await effectiveAssignment(tx, ctx, step),
    source: { kind: step.sourceKind, ruleId: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion, url: step.sourceUrl, quote: visible.sourceQuote, locator: visible.sourceLocator, available: visible.sourceAvailable, notice: visible.sourceNotice }, date: oldDateView(ctx, step, state) };
}
function proposedFields(candidate: Candidate): ReviewFields {
  const g = candidate.generatedFields;
  return { title: g.title, reason: g.reason, domain: g.domain, ownerRole: g.ownerRole, assignedUserId: null,
    source: { ...g.source, available: g.source.url !== null && g.source.quote !== null, notice: null }, date: proposedDateView(candidate) };
}
function preservedFields(step: Step, origin: Origin) {
  return adoptable.filter(field => field === "assignedUserId" ? step.assignedUserId !== null : step[field] !== origin.generatedFields[field]);
}

// A missing proposal is not evidence that the requirement stopped applying.
// Only a usable, permitted source and known-false RULES result justify Earlier.
function originApplicability(input: GenerationInput, origin: Origin, current: ReturnType<typeof proposePlan>): "applicable" | "inapplicable" | "unknown" {
  if (origin.originKind === "gap") return "unknown";
  const packs = input.packs.filter(pack => !pack.fixtureOnly).sort((a, b) => a.release - b.release);
  const declarations = [...new Map(packs.flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const facts = toRulesFacts(input.facts, input.home, { facts: declarations });
  if (origin.originKind === "national") {
    const financing = factValue(facts, "household.financing");
    return origin.semanticKey === "preapproval" && financing === "cash" ? "inapplicable" : "unknown";
  }
  const statePacks = packs.filter(pack => pack.state === factValue(facts, "home.state"));
  const latest = statePacks.at(-1);
  if (!latest || !(input.privateUse || current.evaluation.readiness?.ready)) return "unknown";
  const group = [...new Map(statePacks.flatMap(pack => pack.rules).filter(rule => rule.ruleId === origin.semanticKey).map(rule => [rule.version, rule])).values()];
  if (!group.length) return "unknown";
  const usable = (rule: typeof group[number], date: string) => (input.privateUse || rule.status === "Confirmed") && ruleUsable(rule, date, input.checks)
    && (rule.effectiveFrom === null ? !["period", "fee", "tax"].includes(rule.effect.kind) : rule.effectiveFrom <= date);
  const selection = selectRuleVersion(group, facts, current.asOf);
  if (!selection) {
    // RULES omits groups whose every scope is affirmatively false. This branch
    // uses only the exact origin pin, never choosing a different version.
    if (!group.every(rule => evaluateScope(rule.scope, facts).value === false)) return "unknown";
    const pinned = group.find(rule => String(rule.version) === origin.originVersion);
    if (!pinned) return "unknown";
    const anchor = pinned.effectiveAt === "as_of" ? null : eventSchema.safeParse(factValue(facts, pinned.effectiveAt.eventKey));
    const date = pinned.effectiveAt === "as_of" ? current.asOf : anchor?.success ? anchor.data.on : null;
    return date && usable(pinned, date) ? "inapplicable" : "unknown";
  }
  if (!selection.selected || !selection.date || !usable(selection.selected, selection.date)) return "unknown";
  const scope = evaluateScope(selection.selected.scope, facts);
  if (scope.value === false) return "inapplicable";
  const pack = { ...latest, facts: declarations };
  const condition = evaluateCondition(pack, selection.selected.appliesWhen, factsWithoutInvalidAllocations(pack, facts));
  if (condition.value === false) return "inapplicable";
  return scope.value === true && condition.value === true ? "applicable" : "unknown";
}
async function collect(tx: DomainTx, ctx: Context) {
  const input = await readGenerationInput(tx, ctx);
  const proposal = proposePlan(input);
  const graph = replacementGraph(proposal.candidates);
  const candidates = proposal.candidates.filter(c => c.materialize && c.phase === "pre_offer" && !graph.blocked.has(candidateIdentity(c)));
  const origins = await tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, ctx.plan.id));
  const rows = await tx.select().from(steps).where(and(eq(steps.planId, ctx.plan.id), isNull(steps.dealId)));
  const byStep = new Map(rows.map(step => [step.id, step]));
  const states = await readStepDateStates(tx, ctx, rows);
  const sourceRevisions = new Map<string, number>();
  const edits = rows.length ? await tx.select({ stepId: planEvents.stepId, payload: planEvents.payload }).from(planEvents)
    .where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.event, "step.edited"), inArray(planEvents.stepId, rows.map(step => step.id)))) : [];
  // Count only source edits, in one batch. This content-free revision survives
  // ordinary household edits and avoids hashing protected clauses or locators.
  for (const edit of edits) if (edit.stepId && edit.payload.fields?.some(field => field.startsWith("source"))) sourceRevisions.set(edit.stepId, (sourceRevisions.get(edit.stepId) ?? 0) + 1);
  const activeContexts = new Set(["household", contextKey(input.home)]);
  const changes: Pending[] = [], proposals: Pending[] = [];
  for (const origin of origins) {
    const step = byStep.get(origin.stepId);
    if (!step || !activeContexts.has(origin.contextKey) || origin.dismissedAt || origin.supersededAt) continue;
    if (graph.gaps.some(g => g.contextKey === origin.contextKey && g.predecessorKeys.includes(origin.semanticKey))) continue;
    const successors = candidates.filter(c => c.contextKey === origin.contextKey && c.replacesRuleIds.includes(origin.semanticKey));
    const candidate = successors[0] ?? candidates.find(c => c.contextKey === origin.contextKey && c.semanticKey === origin.semanticKey) ?? null;
    if (candidate && origins.some(row => row.contextKey === candidate.contextKey && row.semanticKey === candidate.semanticKey && row.dismissedAt)) continue;
    if (!candidate && originApplicability(input, origin, proposal) !== "inapplicable") continue;
    const state = states.get(step.id)!;
    const sourceChanged = !sourceMatchesOrigin(origin, step);
    const applicableAgain = !!origin.earlierAt && candidate?.semanticKey === origin.semanticKey;
    const causes = [...(applicableAgain ? ["applicable_again"] : []), ...(sourceChanged ? ["source_changed"] : []), ...(candidate ? [...(candidate.semanticKey !== origin.semanticKey ? ["replacement"] : []), ...(materialChanged(origin, candidate) ? ["evidence_changed"] : []), ...(dateChanged(origin, step, state, candidate) ? ["date_changed"] : [])] : ["inapplicable"])];
    if (!causes.length) continue;
    const successor = candidate ? origins.find(row => row.stepId !== step.id && row.contextKey === candidate.contextKey && row.semanticKey === candidate.semanticKey && !row.earlierAt && !row.supersededAt && !row.dismissedAt) : undefined;
    const successorStep = successor ? byStep.get(successor.stepId) : undefined;
    const existingSuccessor = successor && candidate ? { stepId: successor.stepId, requiresReview: !reusableSuccessor(successor, successorStep, candidate, states.get(successor.stepId)) } : undefined;
    // Keep tracks material evidence, not ordinary successor work or an
    // unconfirmed date refresh. Public work revisions protect submission only.
    const successorHash = successor ? hash({ stepId: successor.stepId, requiresReview: existingSuccessor!.requiresReview,
      materialReviewHash: successor.generatedFields.reviewHash ?? hash(materialFields(successor.generatedFields)) }) : null;
    const comparison = comparisonHash(origin, state, candidate, sourceChanged ? sourceRevisions.get(step.id) ?? 0 : null, applicableAgain, successorHash);
    if (!origin.earlierAt && origin.reviewedProposalHash === comparison) continue;
    const pending = { step, origin, candidate, comparisonHash: comparison, expectedReviewHash: hash({ comparison, version: await currentStepVersion(tx, ctx, step),
      ...(successor ? { successorVersion: successorStep ? await currentStepVersion(tx, ctx, successorStep) : null } : {}) }), causes, state, existingSuccessor };
    if (origin.earlierAt) {
      if (candidate && !origins.some(row => row.stepId !== origin.stepId && row.contextKey === candidate.contextKey && row.semanticKey === candidate.semanticKey && !row.earlierAt && !row.supersededAt && !row.dismissedAt)) proposals.push(pending);
    } else changes.push(pending);
  }
  const newest = new Map<string, Pending>();
  for (const pending of proposals) {
    const key = candidateIdentity(pending.candidate!), previous = newest.get(key);
    const order = previous ? pending.origin.earlierAt!.getTime() - previous.origin.earlierAt!.getTime()
      || pending.step.createdAt.getTime() - previous.step.createdAt.getTime()
      || (pending.step.id > previous.step.id ? 1 : pending.step.id < previous.step.id ? -1 : 0) : 1;
    if (order > 0) newest.set(key, pending);
  }
  // Choose the newest archive before Keep suppression, so an older comparison
  // cannot reappear when the household declines the newest proposal.
  return { changes, proposals: [...newest.values()].filter(pending => pending.origin.reviewedProposalHash !== pending.comparisonHash), origins, activeContexts, graph, proposal };
}
function pendingChoices(pending: Pending): PlanChange["choices"] {
  if (pending.existingSuccessor?.requiresReview) return ["keep"];
  const dateOnly = pending.state.kind === "confirmed" && pending.causes.length === 1 && pending.causes[0] === "date_changed"
    && pending.candidate && unchangedMaterialPin(pending.origin, pending.step, pending.candidate);
  return dateOnly ? ["confirm_date", "keep_date"] : pending.candidate ? ["keep", "replace"] : ["keep", "earlier"];
}
async function projectPending(tx: DomainTx, ctx: Context, pending: Pending): Promise<PlanChange> {
  const merged = pending.candidate ? await replacementContent(tx, ctx, pending, {}) : null;
  return { stepId: pending.step.id, expectedReviewHash: pending.expectedReviewHash, causes: pending.causes,
    choices: pendingChoices(pending), old: await oldFields(tx, ctx, pending.step, pending.state), proposed: pending.candidate ? proposedFields(pending.candidate) : null,
    preservedFields: preservedFields(pending.step, pending.origin), notices: [...(merged?.ok ? merged.notices : []), ...(pending.existingSuccessor?.requiresReview ? [planCopy.successorReviewRequired] : [])],
    ...(pending.existingSuccessor ? { existingSuccessor: pending.existingSuccessor } : {}) };
}

export async function readPlanChanges(actor: string | null, searchId: string): Promise<PlanChangesView | Failure> {
  return getDb().transaction(async tx => {
    const access = await authorizedContext(tx, actor, searchId, false);
    if (!access.ok) return access;
    if (!access.ctx) return emptyView();
    const ctx = access.ctx;
    if (ctx.plan.facts.intake !== undefined && !intakeSchema.safeParse(ctx.plan.facts.intake).success) return fail("intake_unreadable");
    const found = await collect(tx, ctx);
    const gaps = new Set([
      ...found.proposal.evaluation.gaps.map(gap => gap.text),
      ...found.proposal.candidates.filter(candidate => candidate.originKind === "gap").map(candidate => candidate.generatedFields.fullText),
    ]);
    return { ok: true, changes: await Promise.all(found.changes.map(row => projectPending(tx, ctx, row))),
      proposals: await Promise.all(found.proposals.map(async row => ({ ...await projectPending(tx, ctx, row), choices: ["adopt", "keep_earlier"] as PlanProposal["choices"], contextKey: row.candidate!.contextKey, semanticKey: row.candidate!.semanticKey, comparisonOnly: true as const }))),
      gaps: [...found.graph.gaps.map(gap => ({ ...gap, text: planCopy.ambiguousReplacement })), ...[...gaps].map(text => ({ code: "guidance" as const, text }))],
      warnings: [found.proposal.notice, ...found.proposal.guidance ? [found.proposal.guidance] : []],
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function replacementContent(tx: DomainTx, ctx: Context, pending: Pending, options: MergeOptions) {
  const candidate = pending.candidate!, g = candidate.generatedFields, old = pending.step, baseline = pending.origin.generatedFields;
  const fields = Object.fromEntries((["title", "reason", "domain", "ownerRole"] as const).map(field => [field, !options.adoptFields?.includes(field) && old[field] !== baseline[field] ? old[field] : g[field]]));
  const parsed = z.object({ title: z.string().min(1).max(200), reason: z.string().min(1).max(4000), domain: z.enum(["general", "financing", "title", "inspection", "insurance"]), ownerRole: z.enum(["buyer", "partner", "agent", "lender", "title", "attorney", "inspector", "insurance"]) }).safeParse(fields);
  if (!parsed.success) return fail("validation");
  let assignedUserId = options.assignedUserId !== undefined ? options.assignedUserId : options.adoptFields?.includes("assignedUserId") ? null : old.assignedUserId;
  const notices: string[] = [];
  if (assignedUserId && !await effectiveAssignment(tx, ctx, { ...old, ...parsed.data, assignedUserId, dealId: null })) {
    if (options.assignedUserId !== undefined) return fail("validation");
    assignedUserId = null; notices.push(planCopy.assignmentNotCarried, planCopy.assignmentUnavailable);
  }
  return { ok: true as const, content: { ...parsed.data, assignedUserId, sourceKind: g.source.kind, sourceUrl: g.source.url, sourceQuote: g.source.quote, sourceLocator: g.source.locator, sourceRuleKey: g.source.ruleId, sourceRuleVersion: g.source.ruleVersion },
    manualDate: pending.state.kind === "manual" && !options.dropManualDate ? pending.state : null, notices };
}

type Emit = (event: "plan.change_reviewed" | "plan.step_removed" | "step.date_changed", ctx: Context, stepId: string, mutationId: string) => void;
async function write<T>(work: (tx: DomainTx, emit: Emit) => Promise<T>): Promise<T> {
  const diagnostics: Parameters<typeof logEvent>[0][] = [];
  const result = await getDb().transaction(async tx => {
    await captureBarrier(tx);
    return work(tx, (event, ctx, stepId, mutationId) => diagnostics.push({ msg: "plan review command recorded", event, planId: ctx.plan.id, stepId, mutationId }));
  });
  for (const event of diagnostics) logEvent(event);
  return result;
}
async function receipt(tx: DomainTx, ctx: Context, mutationId: string, command: PlanCommand, stepId?: string, choice?: string, adoption?: { contextKey: string; semanticKey: string }): Promise<Failure | Success | null> {
  const [event] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, mutationId)));
  if (!event) return null;
  if (event.actorUserId !== ctx.actor || event.payload.command !== command || !event.payload.reviewResult || (stepId !== undefined && event.stepId !== stepId) || (choice !== undefined && event.payload.choice !== choice) || (adoption && (event.payload.contextKey !== adoption.contextKey || event.payload.semanticKey !== adoption.semanticKey))) return fail("validation");
  return event.payload.reviewResult;
}
async function authorizedStep(tx: DomainTx, actor: string | null, searchId: string, stepId: string) {
  const access = await authorizedContext(tx, actor, searchId, true);
  if (!access.ok) return access;
  if (!access.ctx) return fail("not_found");
  const step = await stepAccess(tx, actor, searchId, stepId, "read", renderState());
  if (!step.ok) return step;
  if (step.step.dealId !== null) return fail("not_found");
  const permission = await stepActionPermission(tx, step.ctx, step.step, "edit");
  return permission.ok ? step : permission;
}
async function saveDecision(tx: DomainTx, ctx: Context, pending: Pending, mutationId: string, command: "review" | "adopt" | "keep_proposal", choice: typeof reviewChoices[number] | "keep_earlier", result: Success, emit: Emit, date?: { next: Step; sourceEventId: string }) {
  const id = randomUUID(), stamp = new Date();
  await tx.insert(planEvents).values({ id, planId: ctx.plan.id, stepId: pending.step.id, actorUserId: ctx.actor, actorRole: ctx.role, event: "plan.change_reviewed", mutationId, createdAt: stamp,
    payload: { command, contextKey: pending.origin.contextKey, semanticKey: command === "review" ? pending.origin.semanticKey : pending.candidate!.semanticKey, choice, stepIds: result.successorStepId ? [pending.step.id, result.successorStepId] : [pending.step.id], hashes: [pending.comparisonHash], reviewResult: result } });
  emit("plan.change_reviewed", ctx, pending.step.id, mutationId);
  if (date) {
    await tx.insert(planEvents).values({ planId: ctx.plan.id, stepId: date.next.id, actorUserId: ctx.actor, actorRole: ctx.role, event: "step.date_changed", parentEventId: id, createdAt: stamp,
      payload: { contextKey: pending.candidate!.contextKey, semanticKey: pending.candidate!.semanticKey, fields: ["dueOn"], oldDate: null, newDate: date.next.dueOn, newDerivation: { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null }, manualDateSourceEventId: date.sourceEventId } });
    emit("step.date_changed", ctx, date.next.id, mutationId);
  }
}
async function replace(tx: DomainTx, ctx: Context, pending: Pending, options: MergeOptions, adoption: boolean): Promise<Failure | { ok: true; next: Step; notices: string[]; carriedDate: string | null }> {
  const candidate = pending.candidate!;
  const merged = await replacementContent(tx, ctx, pending, options);
  if (!merged.ok) return merged;
  const sameKey = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, ctx.plan.id), eq(planStepOrigins.contextKey, candidate.contextKey), eq(planStepOrigins.semanticKey, candidate.semanticKey)));
  if (sameKey.some(row => row.dismissedAt)) return fail("stale_review");
  const existing = sameKey.find(row => row.stepId !== pending.step.id && !row.supersededAt && !row.earlierAt && !row.dismissedAt);
  let next: Step | undefined;
  if (existing) {
    [next] = await tx.select().from(steps).where(and(eq(steps.id, existing.stepId), eq(steps.planId, ctx.plan.id), isNull(steps.dealId)));
    const dateStates = await readStepDateStates(tx, ctx, next ? [next] : []);
    if (!reusableSuccessor(existing, next, candidate, dateStates.get(existing.stepId))) return fail("stale_review");
  }
  const stamp = new Date();
  // Free the active unique key before inserting a same-key successor. Only the
  // origin changes: the predecessor Step, history, attachments and date remain.
  if (!adoption) await tx.update(planStepOrigins).set({ supersededAt: stamp, updatedAt: stamp }).where(eq(planStepOrigins.stepId, pending.step.id));
  if (next) {
    if (!adoption) await tx.update(planStepOrigins).set({ supersededByStepId: next.id }).where(eq(planStepOrigins.stepId, pending.step.id));
    return { ok: true, next, notices: [], carriedDate: null };
  }
  [next] = await tx.insert(steps).values({ ...merged.content, planId: ctx.plan.id, dealId: null, createdByUserId: ctx.actor, dueOn: merged.manualDate?.on ?? null }).returning();
  await journalChange(tx, await captureBarrier(tx), { searchId: ctx.searchId, kind: "step.created", originId: next.id, actorUserId: ctx.actor, stepId: next.id });
  await tx.insert(planStepOrigins).values({ stepId: next.id, planId: ctx.plan.id, contextKey: candidate.contextKey, semanticKey: candidate.semanticKey, originKind: candidate.originKind, originVersion: candidate.originVersion, phase: candidate.phase, inputHash: candidate.inputHash, generatedFields: candidate.generatedFields, dateProposal: candidate.dateProposal });
  if (!adoption) await tx.update(planStepOrigins).set({ supersededByStepId: next.id }).where(eq(planStepOrigins.stepId, pending.step.id));
  return { ok: true, next, notices: merged.notices, carriedDate: merged.manualDate?.sourceEventId ?? null };
}

export async function reviewPlanChange(actor: string | null, searchId: string, stepId: string, input: unknown): Promise<Success | Failure> {
  return write(async (tx, emit) => {
    const access = await authorizedStep(tx, actor, searchId, stepId);
    if (!access.ok) return access;
    const { ctx, step } = access;
    const identity = identitySchema.extend({ choice: z.enum(reviewChoices) }).safeParse(input);
    if (!identity.success) return fail("validation");
    const previous = await receipt(tx, ctx, identity.data.mutationId, "review", step.id, identity.data.choice);
    if (previous) return previous;
    const writable = await stepWriteAccess(tx, ctx, step, "edit");
    if (!writable.ok) return writable;
    const parsed = reviewSchema.safeParse(input);
    if (!parsed.success) return fail("validation");
    const found = await collect(tx, ctx), pending = found.changes.find(row => row.step.id === step.id);
    if (!pending || pending.expectedReviewHash !== parsed.data.expectedReviewHash) return fail("stale_review");
    const { choice, mutationId } = parsed.data;
    if (choice === "replace" && pending.existingSuccessor?.requiresReview) return fail("stale_review");
    if (!pendingChoices(pending).includes(choice)) return fail("validation");
    let result: Success = { ok: true, stepId, successorStepId: null, choice };
    let date: { next: Step; sourceEventId: string } | undefined;
    if (choice === "replace") {
      const replacement = await replace(tx, ctx, pending, parsed.data, false);
      if (!replacement.ok) return replacement;
      result = { ...result, successorStepId: replacement.next.id, ...(replacement.notices.length ? { notices: replacement.notices } : {}) };
      if (replacement.carriedDate) date = { next: replacement.next, sourceEventId: replacement.carriedDate };
    } else await tx.update(planStepOrigins).set({ reviewedProposalHash: pending.comparisonHash, ...(choice === "earlier" ? { earlierAt: new Date() } : {}), updatedAt: new Date() }).where(eq(planStepOrigins.stepId, stepId));
    await saveDecision(tx, ctx, pending, mutationId, "review", choice, result, emit, date);
    return result;
  });
}

export async function removePlanStep(actor: string | null, searchId: string, stepId: string, input: unknown): Promise<Success | Failure> {
  return write(async (tx, emit) => {
    const access = await authorizedStep(tx, actor, searchId, stepId);
    if (!access.ok) return access;
    const { ctx, step } = access;
    const identity = identitySchema.safeParse(input);
    if (!identity.success) return fail("validation");
    const previous = await receipt(tx, ctx, identity.data.mutationId, "remove", stepId);
    if (previous) return previous;
    const writable = await stepWriteAccess(tx, ctx, step, "edit");
    if (!writable.ok) return writable;
    const parsed = removeSchema.safeParse(input);
    if (!parsed.success) return fail("validation");
    if (parsed.data.expectedVersion !== await currentStepVersion(tx, ctx, step)) return fail("stale_step");
    const [origin] = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.stepId, stepId), eq(planStepOrigins.planId, ctx.plan.id)));
    if (!origin) return fail("validation");
    const result: Success = { ok: true, stepId, successorStepId: null, choice: "remove" };
    const stamp = new Date();
    await tx.update(planStepOrigins).set({ dismissedAt: stamp, updatedAt: stamp }).where(eq(planStepOrigins.stepId, stepId));
    await tx.insert(planEvents).values({ planId: ctx.plan.id, stepId, actorUserId: ctx.actor, actorRole: ctx.role, event: "plan.step_removed", mutationId: parsed.data.mutationId, createdAt: stamp,
      payload: { command: "remove", contextKey: origin.contextKey, semanticKey: origin.semanticKey, choice: "remove", reviewResult: result } });
    emit("plan.step_removed", ctx, stepId, parsed.data.mutationId);
    return result;
  });
}

export async function adoptPlanProposal(actor: string | null, searchId: string, input: unknown): Promise<Success | Failure> {
  return write(async (tx, emit) => {
    const access = await authorizedContext(tx, actor, searchId, true);
    if (!access.ok) return access;
    if (!access.ctx) return fail("not_found");
    const ctx = access.ctx;
    const identity = identitySchema.extend({ contextKey: z.string().min(1).max(200), semanticKey: z.string().min(1).max(200) }).safeParse(input);
    if (!identity.success) return fail("validation");
    const previous = await receipt(tx, ctx, identity.data.mutationId, "adopt", undefined, "replace", identity.data);
    if (previous) return previous;
    const parsed = adoptionSchema.safeParse(input);
    if (!parsed.success) return fail("validation");
    const found = await collect(tx, ctx);
    if (!found.activeContexts.has(parsed.data.contextKey) || found.origins.some(row => row.contextKey === parsed.data.contextKey && row.semanticKey === parsed.data.semanticKey && row.dismissedAt)) return fail("step_read_only");
    const pending = found.proposals.find(row => row.candidate?.contextKey === parsed.data.contextKey && row.candidate.semanticKey === parsed.data.semanticKey && row.expectedReviewHash === parsed.data.expectedReviewHash);
    if (!pending || pending.expectedReviewHash !== parsed.data.expectedReviewHash) return fail("stale_review");
    const replacement = await replace(tx, ctx, pending, parsed.data, true);
    if (!replacement.ok) return replacement;
    const result: Success = { ok: true, stepId: pending.step.id, successorStepId: replacement.next.id, choice: "replace", ...(replacement.notices.length ? { notices: replacement.notices } : {}) };
    await saveDecision(tx, ctx, pending, parsed.data.mutationId, "adopt", "replace", result, emit, replacement.carriedDate ? { next: replacement.next, sourceEventId: replacement.carriedDate } : undefined);
    return result;
  });
}

export async function keepPlanProposal(actor: string | null, searchId: string, input: unknown): Promise<Success | Failure> {
  return write(async (tx, emit) => {
    const access = await authorizedContext(tx, actor, searchId, true);
    if (!access.ok) return access;
    if (!access.ctx) return fail("not_found");
    const ctx = access.ctx;
    const identity = identitySchema.extend({ contextKey: z.string().min(1).max(200), semanticKey: z.string().min(1).max(200) }).safeParse(input);
    if (!identity.success) return fail("validation");
    const previous = await receipt(tx, ctx, identity.data.mutationId, "keep_proposal", undefined, "keep_earlier", identity.data);
    if (previous) return previous;
    const parsed = keepProposalSchema.safeParse(input);
    if (!parsed.success) return fail("validation");
    const found = await collect(tx, ctx);
    if (!found.activeContexts.has(parsed.data.contextKey) || found.origins.some(row => row.contextKey === parsed.data.contextKey && row.semanticKey === parsed.data.semanticKey && row.dismissedAt)) return fail("step_read_only");
    const pending = found.proposals.find(row => row.candidate?.contextKey === parsed.data.contextKey && row.candidate.semanticKey === parsed.data.semanticKey && row.expectedReviewHash === parsed.data.expectedReviewHash);
    if (!pending) return fail("stale_review");
    const result: Success = { ok: true, stepId: pending.step.id, successorStepId: null, choice: "keep_earlier" };
    await tx.update(planStepOrigins).set({ reviewedProposalHash: pending.comparisonHash }).where(eq(planStepOrigins.stepId, pending.step.id));
    await saveDecision(tx, ctx, pending, parsed.data.mutationId, "keep_proposal", "keep_earlier", result, emit);
    return result;
  });
}
