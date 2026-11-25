import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { planEvents, planStepOrigins, steps } from "../db/schema";
import { stepAccess, stepActionPermission, stepWriteAccess } from "../deals/access";
import { denied, type Context, type Step } from "../deals/context";
import { addressKey } from "../jurisdictions/model";
import { canonicalJson } from "../state-rules/model";
import { currentStepVersion, nextStepUpdatedAt, withStepEvents } from "../steps/events";
import type { DomainTx } from "./commands";
import { calculateDateProposal, dateReviewHash } from "./date-proposals";
import { readStepDateState, readStepDateStates, stepDateDerivation, stepDateSource } from "./date-state";
import { readGenerationInput } from "./evidence";
import { intakeSchema, type StepDateResult } from "./model";
import type { GenerationInput } from "./proposals";
import { dateReconfirmationAllowed } from "./review";

type Origin = typeof planStepOrigins.$inferSelect;
export type DateProposalChange = { stepId: string; semanticKey: string; inputHash: string; version: number };
const dateFailure = <C extends "intake_unreadable" | "date_ineligible" | "stale_step" | "date_review_required">(code: C) => ({ ok: false as const, code });
const identitySchema = z.object({ mutationId: z.uuid() });
const confirmSchema = z.strictObject({ mutationId: z.uuid(), expectedVersion: z.string(), expectedProposalHash: z.string().regex(/^[a-f0-9]{64}$/) });
function exactPin(step: Step, origin: Origin | undefined) {
  if (!origin || origin.originKind !== "rule" || step.dealId !== null || step.sourceKind !== "state_rule"
    || step.sourceRuleKey !== origin.semanticKey || step.sourceRuleVersion !== origin.originVersion
    || !/^[1-9]\d*$/.test(step.sourceRuleVersion ?? "")) return null;
  const version = Number(step.sourceRuleVersion);
  return Number.isSafeInteger(version) ? { ruleId: origin.semanticKey, version } : null;
}
function matchesContext(input: GenerationInput, origin: Origin) {
  return input.home !== null && origin.contextKey === `home:${input.home.id}:${addressKey(input.home)}`;
}
async function prepare(tx: DomainTx, ctx: Context, step: Step) {
  if (ctx.plan.facts.intake !== undefined && !intakeSchema.safeParse(ctx.plan.facts.intake).success) return dateFailure("intake_unreadable");
  const [origin] = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id)));
  const pin = exactPin(step, origin);
  if (!pin || !origin) return dateFailure("date_ineligible");
  const input = await readGenerationInput(tx, ctx);
  if (!matchesContext(input, origin)) return denied("step_read_only");
  const calculation = calculateDateProposal(input, pin);
  const view = { ok: true as const, stepId: step.id, eligible: calculation.eligible, proposal: calculation.proposal,
    missing: calculation.missing, questions: calculation.questions,
    expectedVersion: await currentStepVersion(tx, ctx, step), expectedProposalHash: calculation.proposal?.inputHash ?? null,
  };
  return { ok: true as const, origin, calculation, view };
}

export async function readStepDateProposal(actor: string | null, searchId: string, stepId: string) {
  return getDb().transaction(async tx => {
    const access = await stepAccess(tx, actor, searchId, stepId, "read", Object.assign(new Set<string>(), { render: true }));
    if (!access.ok) return access;
    const permission = await stepActionPermission(tx, access.ctx, access.step, "edit");
    if (!permission.ok) return permission;
    const mutable = await stepWriteAccess(tx, access.ctx, access.step, "edit");
    if (!mutable.ok) return mutable;
    const prepared = await prepare(tx, access.ctx, access.step);
    return prepared.ok ? prepared.view : prepared;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
export type StepDateReadResponse = Awaited<ReturnType<typeof readStepDateProposal>>;

export async function confirmStepDate(actor: string | null, searchId: string, stepId: string, input: unknown) {
  return withStepEvents(async (tx, record) => {
    // Read authorization takes the command Plan lock; role authority precedes
    // nonce replay, and lifecycle/stale checks follow the actor-bound receipt.
    const access = await stepAccess(tx, actor, searchId, stepId, "read");
    if (!access.ok) return access;
    const { ctx, step } = access;
    const permission = await stepActionPermission(tx, ctx, step, "edit");
    if (!permission.ok) return permission;
    const identity = identitySchema.safeParse(input);
    if (!identity.success) return denied("validation");
    const [previous] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, identity.data.mutationId)));
    if (previous) return previous.actorUserId === ctx.actor && previous.stepId === step.id && previous.event === "step.date_confirmed" && previous.payload.command === "confirm_date" && previous.payload.dateResult
      ? previous.payload.dateResult : denied("validation");
    const mutable = await stepWriteAccess(tx, ctx, step, "edit");
    if (!mutable.ok) return mutable;
    const parsed = confirmSchema.safeParse(input);
    if (!parsed.success) return denied("validation");
    if (parsed.data.expectedVersion !== await currentStepVersion(tx, ctx, step)) return dateFailure("stale_step");
    const prepared = await prepare(tx, ctx, step);
    if (!prepared.ok) return prepared;
    const { calculation, origin } = prepared;
    if (!calculation.eligible) return dateFailure("date_ineligible");
    if (parsed.data.expectedProposalHash !== calculation.proposal.inputHash) return { ...prepared.view, ok: false as const, code: "stale_proposal" as const };
    if (calculation.proposal.on === null) return { ...prepared.view, ok: false as const, code: "date_unresolved" as const };
    // Material rule/source changes require replacement even after Keep. Date
    // changes alone may be explicitly accepted without replacing household work.
    if (!await dateReconfirmationAllowed(tx, ctx, step)) return dateFailure("date_review_required");
    const state = await readStepDateState(tx, ctx, step);
    if (state.kind === "confirmed" && dateReviewHash(origin.dateProposal) === dateReviewHash(calculation.proposal)) {
      return { ok: true as const, stepId, on: state.on, confirmedAt: state.confirmedAt };
    }
    const stamp = new Date(), fields = calculation.coreFields;
    const [changed] = await tx.update(steps).set({ dueOn: fields.due_on, countsFromOn: fields.counts_from_on, countsFromKey: fields.counts_from_key,
      periodDays: fields.period_days, dayBasis: fields.day_basis, countingConvention: fields.counting_convention,
      updatedAt: nextStepUpdatedAt(step, stamp),
    }).where(eq(steps.id, step.id)).returning();
    await tx.update(planStepOrigins).set({ dateProposal: calculation.proposal, reviewedProposalHash: null, updatedAt: stamp }).where(eq(planStepOrigins.stepId, step.id));
    const result: StepDateResult = { ok: true, stepId: step.id, on: calculation.proposal.on, confirmedAt: stamp.toISOString() };
    await record(ctx, changed, parsed.data.mutationId, [{ event: "step.date_confirmed", payload: {
      command: "confirm_date", dateResult: result, fields: ["dueOn", "countsFromOn", "countsFromKey", "periodDays", "dayBasis", "countingConvention"],
      oldDate: step.dueOn, newDate: changed.dueOn, oldDerivation: stepDateDerivation(step), newDerivation: stepDateDerivation(changed),
      sourceReferences: { old: stepDateSource(step), new: stepDateSource(changed) },
      hashes: [calculation.proposal.inputHash], versions: [Number(calculation.proposal.ruleVersion)],
    } }], stamp);
    return result;
  });
}

// Called only by authorized generation/intake commands holding the Plan lock.
// Step dates and immutable creation evidence stay put. Only a RULES-confirmed
// date freezes the accepted origin proposal; manual/legacy dates are independent.
export async function syncDateProposals(tx: DomainTx, ctx: Context, input: GenerationInput, origins: Origin[], onChange?: (change: DateProposalChange) => void) {
  const active = origins.filter(origin => origin.planId === ctx.plan.id && !origin.supersededAt && !origin.dismissedAt && !origin.earlierAt && matchesContext(input, origin));
  if (!active.length) return 0;
  const rows = await tx.select().from(steps).where(and(eq(steps.planId, ctx.plan.id), inArray(steps.id, active.map(origin => origin.stepId))));
  const states = await readStepDateStates(tx, ctx, rows);
  let changed = 0;
  for (const step of rows) {
    if (states.get(step.id)?.kind === "confirmed") continue;
    const origin = active.find(origin => origin.stepId === step.id)!;
    const pin = exactPin(step, origin);
    if (!pin) continue;
    const calculation = calculateDateProposal(input, pin);
    if (!calculation.eligible || canonicalJson(origin.dateProposal) === canonicalJson(calculation.proposal)) continue;
    const updated = await tx.update(planStepOrigins).set({ dateProposal: calculation.proposal, updatedAt: new Date() })
      .where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id))).returning({ stepId: planStepOrigins.stepId });
    if (!updated.length) continue;
    changed++;
    onChange?.({ stepId: step.id, semanticKey: origin.semanticKey, inputHash: calculation.proposal.inputHash, version: pin.version });
  }
  return changed;
}
