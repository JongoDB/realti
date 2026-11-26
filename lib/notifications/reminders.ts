import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { homes, notificationOpportunities, notificationPreferences, notificationUsers, plans, ruleSources, ruleVersionSources, statePackReleases, stateRuleVersions, steps } from "../db/schema";
import { stepAccess } from "../deals/access";
import { effectiveAssignment, planContext, stepVisible, type Context, type Step } from "../deals/context";
import { isHousehold, toWorkspaceRole } from "../roles";
import type { DomainTx } from "../plans/commands";
import { readPlanHome } from "../plans/context-home";
import { readStepDateState } from "../plans/date-state";
import { generationEvidence } from "../plans/evidence";
import { stepReadOnlyReason } from "../plans/lifecycle";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { evaluateCondition, evaluateScope } from "../state-rules/conditions";
import { selectRuleVersion } from "../state-rules/selection";
import { canonicalJson } from "../state-rules/model";
import type { queueDailyEnvelope } from "./envelopes";
import { accessEpochKey, notificationAccess } from "./preferences";
import { readReminderDateContext, reminderTimingFromContext } from "./reminder-dates";

type Opportunity = typeof notificationOpportunities.$inferSelect;
type Preference = typeof notificationPreferences.$inferSelect;
type Draft = Parameters<typeof queueDailyEnvelope>[0]["opportunities"][number];
export type ReminderGroup = { preferenceId: string; searchId: string; userId: string; batchOn: string; opportunities: Draft[]; priority: 0 | 1 | 3; oldestOn: string };
export class ReminderScanInterrupted extends Error {
  constructor() { super("reminder_scan_interrupted"); this.name = "ReminderScanInterrupted"; }
}
const renderMode = () => Object.assign(new Set<string>(), { render: true });

// Ownership is independent of consent: an opted-out assignee is never silently
// replaced by another professional or a household recipient.
async function ownership(tx: DomainTx, ctx: Context, step: Step) {
  const assigned = await effectiveAssignment(tx, ctx, step);
  async function visible(actor: string) {
    const candidate = await planContext(tx, actor, ctx.searchId, step.dealId, renderMode());
    return candidate.ok && await stepVisible(tx, candidate, step);
  }
  if (assigned && await visible(assigned)) return { primary: [assigned], coordinator: false };
  const roles = ctx.memberRows.filter(({ member }) => !member.removedAt).map(({ member }) => ({ id: member.userId, role: toWorkspaceRole(member.role) }));
  if (step.ownerRole === "partner") {
    const partners: string[] = [];
    for (const person of roles.filter(person => person.role === "partner")) if (await visible(person.id)) partners.push(person.id);
    if (partners.length) return { primary: [...new Set(partners)], coordinator: false };
  }
  const buyer = roles.find(person => person.role === "buyer");
  return { primary: buyer && await visible(buyer.id) ? [buyer.id] : [], coordinator: step.ownerRole !== "buyer" };
}

async function dateEvidence(tx: DomainTx, ctx: Context, step: Step, now: Date) {
  const state = await readStepDateState(tx, ctx, step);
  if (state.kind === "manual" && state.setByUserId && new Date(state.setAt) <= now) return state;
  if (state.kind === "confirmed" && new Date(state.confirmedAt) <= now) return state;
  return null;
}

// Server-private read model. The UI projects only the caller's recipient status;
// no context, actor IDs, another person's preferences or mailbox state is a DTO.
export async function readReminderStep(tx: DomainTx, actorId: string, searchId: string, stepId: string, now: Date) {
  const access = await stepAccess(tx, actorId, searchId, stepId, "read", renderMode());
  if (!access.ok) return null;
  const { ctx, step } = access;
  const owners = await ownership(tx, ctx, step);
  const [pref] = await tx.select({ copies: notificationPreferences.copies }).from(notificationPreferences)
    .where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actorId)));
  const recipient = owners.primary.includes(actorId) || (isHousehold(ctx.role) && pref?.copies === true);
  const actionable = ["todo", "in_progress"].includes(step.status) && ctx.deal?.status !== "terminated" && !await stepReadOnlyReason(tx, ctx, step);
  const evidence = await dateEvidence(tx, ctx, step, now);
  const date = await readReminderDateContext(tx, ctx, step);
  return { step, ctx, actionable, hasDateEvidence: evidence !== null, needsOwner: owners.coordinator, recipient, date,
    evidence, coordinator: owners.coordinator && owners.primary.includes(actorId) };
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
  const sources = await tx.select({ health: ruleSources.health, nextDueAt: ruleSources.nextDueAt }).from(ruleVersionSources)
    .innerJoin(ruleSources, eq(ruleSources.sourceId, ruleVersionSources.sourceId))
    .where(and(eq(ruleVersionSources.ruleId, step.sourceRuleKey), eq(ruleVersionSources.version, version)));
  if (!sources.length || sources.some(source => source.health !== "healthy" || source.nextDueAt <= now)) return true;
  const [dealHome] = ctx.deal?.homeId ? await tx.select().from(homes).where(and(eq(homes.id, ctx.deal.homeId), eq(homes.searchId, ctx.searchId))) : [];
  const home = ctx.deal ? dealHome ?? null : await readPlanHome(tx, ctx);
  const declarations = [...new Map(packs.flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const facts = toRulesFacts(ctx.plan.facts, home, { facts: declarations });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const selected = selectRuleVersion(versions, facts, today)?.selected;
  return !!selected && selected.version > version && evaluateScope(selected.scope, facts).value === true && evaluateCondition({ facts: declarations }, selected.appliesWhen, facts).value === true;
}

async function opportunityForStep(tx: DomainTx, pref: Preference, stepId: string, now: Date): Promise<Draft | null> {
  const view = await readReminderStep(tx, pref.userId, pref.searchId, stepId, now);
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
  const candidates = await tx.select({ id: steps.id }).from(steps).innerJoin(plans, eq(plans.id, steps.planId))
    .where(and(eq(plans.searchId, pref.searchId), inArray(steps.status, ["todo", "in_progress"])));
  const opportunities: Draft[] = [];
  for (const step of candidates) {
    if (!continueScan()) throw new ReminderScanInterrupted();
    const opportunity = await opportunityForStep(tx, pref, step.id, now);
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
