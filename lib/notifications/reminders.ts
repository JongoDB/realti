import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { homes, notificationOpportunities, notificationPreferences, notificationUsers, planStepOrigins, plans, ruleSources, ruleVersionSources, statePackReleases, stateRuleVersions, steps } from "../db/schema";
import { effectiveAssignment, planContext, stepVisible, type Context, type Step } from "../deals/context";
import { isHousehold, toWorkspaceRole } from "../roles";
import type { DomainTx } from "../plans/commands";
import { readPlanHome } from "../plans/context-home";
import { readStepDateStates, type StepDateState } from "../plans/date-state";
import { generationEvidence } from "../plans/evidence";
import { stepReadOnlyReason } from "../plans/lifecycle";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { evaluateCondition, evaluateScope } from "../state-rules/conditions";
import { selectRuleVersion } from "../state-rules/selection";
import { canonicalJson } from "../state-rules/model";
import { sourceCheckWindow } from "../state-rules/freshness";
import type { queueDailyEnvelope } from "./envelopes";
import { accessEpochKey, notificationAccess } from "./preferences";
import { REMINDER_LEADS, readReminderDateContexts, reminderTimingFromContext, type ReminderDateContext } from "./reminder-dates";

type Opportunity = typeof notificationOpportunities.$inferSelect;
type Preference = typeof notificationPreferences.$inferSelect;
type Draft = Parameters<typeof queueDailyEnvelope>[0]["opportunities"][number];
export type ReminderGroup = { preferenceId: string; searchId: string; userId: string; batchOn: string; opportunities: Draft[]; priority: 0 | 1 | 3; oldestOn: string };
export class ReminderScanInterrupted extends Error {
  constructor() { super("reminder_scan_interrupted"); this.name = "ReminderScanInterrupted"; }
}
const renderMode = () => Object.assign(new Set<string>(), { render: true });

// Inputs are current CORE-effective assignment and active same-scope members.
// Consent is deliberately absent: opting out never elects a replacement.
export function reminderOwners(ownerRole: Step["ownerRole"], effectiveAssignee: string | null, members: { userId: string; role: string }[]) {
  if (effectiveAssignee) return { primary: [effectiveAssignee], coordinator: false };
  const partners = members.filter(member => toWorkspaceRole(member.role) === "partner").map(member => member.userId);
  if (ownerRole === "partner" && partners.length) return { primary: [...new Set(partners)], coordinator: false };
  const buyer = members.find(member => toWorkspaceRole(member.role) === "buyer");
  return { primary: buyer ? [buyer.userId] : [], coordinator: ownerRole !== "buyer" };
}

export function reminderDateEvidenceEligible(state: StepDateState, now: Date) {
  return (state.kind === "manual" && !!state.setByUserId && new Date(state.setAt) <= now)
    || (state.kind === "confirmed" && new Date(state.confirmedAt) <= now);
}

export function reminderDateWindow(now: Date) {
  const midnight = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const on = (days: number) => new Date(midnight + days * 86_400_000).toISOString().slice(0, 10);
  return { from: on(Math.min(...REMINDER_LEADS) - 1), to: on(Math.max(...REMINDER_LEADS) + 1) };
}

type ReminderStepRead = { step: Step; ctx: Context; actionable: boolean; hasDateEvidence: boolean; needsOwner: boolean;
  recipient: boolean; date: ReminderDateContext; evidence: StepDateState | null; coordinator: boolean };

/** One read batch per authorized context; never persists repairs or shares a cache across transactions. */
async function readSteps(tx: DomainTx, actorId: string, searchId: string, now: Date,
  options: { dueWindow?: boolean; continueScan?: () => boolean; stepId?: string } = {}): Promise<ReminderStepRead[]> {
  const proceed = () => { if (options.continueScan && !options.continueScan()) throw new ReminderScanInterrupted(); };
  proceed();
  const window = reminderDateWindow(now);
  const candidates = await tx.select({ step: steps }).from(steps).innerJoin(plans, eq(plans.id, steps.planId))
    .where(and(eq(plans.searchId, searchId), inArray(steps.status, ["todo", "in_progress"]), isNotNull(steps.dueOn),
      options.stepId ? eq(steps.id, options.stepId) : undefined,
      options.dueWindow === false ? undefined : and(gte(steps.dueOn, window.from), lte(steps.dueOn, window.to))));
  if (!candidates.length) return [];
  const [pref] = await tx.select({ copies: notificationPreferences.copies }).from(notificationPreferences)
    .where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actorId)));
  const result: ReminderStepRead[] = [];
  const contexts = [...new Set(candidates.map(({ step }) => step.dealId))];
  for (const dealId of contexts) {
    proceed();
    const ctx = await planContext(tx, actorId, searchId, dealId, renderMode());
    if (!ctx.ok) continue;
    const visible: Step[] = [];
    for (const { step } of candidates) if (step.dealId === dealId && await stepVisible(tx, ctx, step)) visible.push(step);
    if (!visible.length) continue;
    const origins = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, ctx.plan.id), inArray(planStepOrigins.stepId, visible.map(step => step.id))));
    const originByStep = new Map(origins.map(origin => [origin.stepId, origin]));
    const home = origins.some(origin => origin.contextKey !== "household") ? await readPlanHome(tx, ctx) : null;
    const states = await readStepDateStates(tx, ctx, visible);
    const evidenced = visible.filter(step => reminderDateEvidenceEligible(states.get(step.id)!, now));
    const dates = await readReminderDateContexts(tx, ctx, evidenced);
    const members = ctx.memberRows.filter(({ member }) => !member.removedAt).map(({ member }) => ({ userId: member.userId, role: member.role }));
    for (const step of visible) {
      proceed();
      const owners = reminderOwners(step.ownerRole, await effectiveAssignment(tx, ctx, step), members);
      const evidence = states.get(step.id)!;
      const hasDateEvidence = reminderDateEvidenceEligible(evidence, now);
      const actionable = ctx.deal?.status !== "terminated" && !await stepReadOnlyReason(tx, ctx, step,
        { planId: ctx.plan.id, stepId: step.id, origin: originByStep.get(step.id) ?? null, home });
      result.push({ step, ctx, actionable, hasDateEvidence, needsOwner: owners.coordinator,
        recipient: owners.primary.includes(actorId) || (isHousehold(ctx.role) && pref?.copies === true),
        date: dates.get(step.id) ?? { zone: null, cutoff: null, timed: false, missing: true },
        evidence: hasDateEvidence ? evidence : null, coordinator: owners.coordinator && owners.primary.includes(actorId) });
    }
  }
  return result;
}

export async function readReminderSteps(tx: DomainTx, actorId: string, searchId: string, now: Date,
  options: { dueWindow?: boolean; continueScan?: () => boolean } = {}) {
  return readSteps(tx, actorId, searchId, now, options);
}

// Direct admission rechecks the requested Step even outside discovery's window.
export async function readReminderStep(tx: DomainTx, actorId: string, searchId: string, stepId: string, now: Date) {
  return (await readSteps(tx, actorId, searchId, now, { stepId, dueWindow: false }))[0] ?? null;
}

async function currentPreference(tx: DomainTx, pref: Preference, now: Date) {
  if (!pref.reminders || !pref.remindersEnabledAt || pref.remindersEnabledAt > now || pref.reminderCopyVersion === null) return false;
  const [state] = await tx.select({ stopAll: notificationUsers.stopAll }).from(notificationUsers).where(eq(notificationUsers.userId, pref.userId));
  if (state?.stopAll) return false;
  const access = await notificationAccess(tx, pref.userId, pref.searchId);
  return !!access?.remindersAllowed && accessEpochKey(access.epoch) === accessEpochKey(pref.accessEpoch);
}

async function ruleWarning(tx: DomainTx, ctx: Context, step: Step, now: Date, zone: string | null) {
  if (step.sourceKind !== "state_rule") return false;
  if (!step.sourceRuleKey || !/^[1-9]\d*$/.test(step.sourceRuleVersion ?? "")) return true;
  const version = Number(step.sourceRuleVersion);
  if (!Number.isSafeInteger(version)) return true;
  const [pin] = await tx.select({ state: statePackReleases.state }).from(stateRuleVersions)
    .innerJoin(statePackReleases, eq(statePackReleases.id, stateRuleVersions.packId))
    .where(and(eq(stateRuleVersions.ruleId, step.sourceRuleKey), eq(stateRuleVersions.version, version)));
  if (!pin) return true;
  const { packs } = await generationEvidence.load(tx, pin.state);
  const versions = packs.flatMap(pack => pack.rules).filter(rule => rule.ruleId === step.sourceRuleKey);
  const exact = versions.find(rule => rule.version === version);
  if (!exact || ["needs-re-check", "retired"].includes(exact.status)) return true;
  const sources = await tx.select({ health: ruleSources.health, intervalDays: ruleSources.intervalDays, lastSuccessAt: ruleSources.lastSuccessAt, nextDueAt: ruleSources.nextDueAt }).from(ruleVersionSources)
    .innerJoin(ruleSources, eq(ruleSources.sourceId, ruleVersionSources.sourceId))
    .where(and(eq(ruleVersionSources.ruleId, step.sourceRuleKey), eq(ruleVersionSources.version, version)));
  if (!sources.length || sources.some(source => source.health !== "healthy" || sourceCheckWindow(source, now).overdue)) return true;
  const [dealHome] = ctx.deal?.homeId ? await tx.select().from(homes).where(and(eq(homes.id, ctx.deal.homeId), eq(homes.searchId, ctx.searchId))) : [];
  const home = ctx.deal ? dealHome ?? null : await readPlanHome(tx, ctx);
  const declarations = [...new Map(packs.flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const facts = toRulesFacts(ctx.plan.facts, home, { facts: declarations });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const selected = selectRuleVersion(versions, facts, today)?.selected;
  return !!selected && selected.version > version && evaluateScope(selected.scope, facts).value === true && evaluateCondition({ facts: declarations }, selected.appliesWhen, facts).value === true;
}

async function opportunityForStep(tx: DomainTx, pref: Preference, stepId: string, now: Date, prepared?: ReminderStepRead): Promise<Draft | null> {
  const view = prepared ?? await readReminderStep(tx, pref.userId, pref.searchId, stepId, now);
  if (!view || !view.actionable || !view.hasDateEvidence || !view.recipient) return null;
  const timing = reminderTimingFromContext(view.step.dueOn, view.date, now);
  if (!timing) return null;
  const warning = await ruleWarning(tx, view.ctx, view.step, now, view.date.zone);
  const fingerprint = createHash("sha256").update(canonicalJson({ stepId, userId: pref.userId, dueOn: timing.dueOn,
    ownerRole: view.step.ownerRole, assignedUserId: await effectiveAssignment(tx, view.ctx, view.step), dealId: view.step.dealId,
    status: view.step.status, evidence: view.evidence, zone: timing.zone, cutoff: timing.cutoff?.toISOString() ?? null,
    expiresAt: timing.expiresAt.toISOString(), lead: timing.lead, coordinator: view.coordinator, warning,
    access: accessEpochKey(pref.accessEpoch), copies: pref.copies })).digest("hex");
  return { kind: "reminder", stepId, dueOn: timing.dueOn, lead: timing.lead, zone: timing.zone,
    cutoff: timing.cutoff, expiresAt: timing.expiresAt, coordinator: view.coordinator, warning, fingerprint };
}

export async function readReminderGroup(tx: DomainTx, preferenceId: string, now: Date, continueScan: () => boolean = () => true): Promise<ReminderGroup | null> {
  if (!continueScan()) throw new ReminderScanInterrupted();
  const [pref] = await tx.select().from(notificationPreferences).where(eq(notificationPreferences.id, preferenceId));
  if (!pref || !await currentPreference(tx, pref, now)) return null;
  const candidates = await readReminderSteps(tx, pref.userId, pref.searchId, now, { continueScan });
  const opportunities: Draft[] = [];
  for (const view of candidates) {
    if (!continueScan()) throw new ReminderScanInterrupted();
    const opportunity = await opportunityForStep(tx, pref, view.step.id, now, view);
    if (opportunity) opportunities.push(opportunity);
  }
  if (!opportunities.length) return null;
  return { preferenceId: pref.id, searchId: pref.searchId, userId: pref.userId, batchOn: now.toISOString().slice(0, 10), opportunities,
    priority: Math.min(...opportunities.map(opportunity => opportunity.lead!)) as 0 | 1 | 3,
    oldestOn: opportunities.map(opportunity => opportunity.dueOn!).sort()[0] };
}

// Called by 55a at selection and immediately before each provider attempt.
// Re-read the date, assignment, consent, scope and lifecycle; never trust the
// eligibility evidence stored when the opportunity was first discovered.
export async function evaluateReminder(tx: DomainTx, opportunity: Opportunity, now: Date): Promise<{ fingerprint: string } | null> {
  if (opportunity.kind !== "reminder" || !opportunity.stepId) return null;
  const [pref] = await tx.select().from(notificationPreferences).where(and(eq(notificationPreferences.searchId, opportunity.searchId), eq(notificationPreferences.userId, opportunity.userId)));
  if (!pref || !await currentPreference(tx, pref, now)) return null;
  const current = await opportunityForStep(tx, pref, opportunity.stepId, now);
  if (!current || current.dueOn !== opportunity.dueOn || current.lead !== opportunity.lead) return null;
  return { fingerprint: current.fingerprint };
}
