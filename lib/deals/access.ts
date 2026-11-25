import { and, eq, isNull } from "drizzle-orm";
import { dealCopy } from "../copy/deals";
import { documents, documentGrants, stepDocuments, steps, plans, planStepOrigins } from "../db/schema";
import { stepReadOnlyReason } from "../plans/lifecycle";
import { type DomainTx } from "../plans/commands";
import { isHousehold, isLightRole } from "../roles";
import { type Context, type Step, type StaleSearches, denied, effectiveAssignment, planContext, stepVisible, uuidPattern } from "./context";

export type StepAction = "read" | "edit" | "delete" | "start" | "complete" | "reopen";
export type DocumentAction = "read" | "edit" | "attach" | "detach" | "grant" | "revoke" | "delete";
export async function documentVisible(tx: DomainTx, ctx: Context, doc: typeof documents.$inferSelect) {
  if (doc.deletedAt || doc.planId !== ctx.plan.id || doc.dealId !== (ctx.deal?.id ?? null)) return false;
  if (isHousehold(ctx.role)) return true;
  if (!ctx.participant || !doc.dealId) return false;
  const [grant] = await tx.select().from(documentGrants).where(and(eq(documentGrants.documentId, doc.id), eq(documentGrants.participantId, ctx.participant.id)));
  if (grant) return true;
  if (!isLightRole(ctx.role)) return false;
  const attached = await tx.select({ step: steps }).from(stepDocuments).innerJoin(steps, eq(steps.id, stepDocuments.stepId))
    .where(and(eq(stepDocuments.documentId, doc.id), eq(stepDocuments.sharedWithParticipantId, ctx.participant.id)));
  for (const { step } of attached) {
    if (step.planId === doc.planId && step.dealId === doc.dealId && step.ownerRole === ctx.role && await effectiveAssignment(tx, ctx, step) === ctx.actor) return true;
  }
  return false;
}

export async function projectStep(tx: DomainTx, ctx: Context, step: Step) {
  let sourceAvailable = step.sourceKind !== "document" && step.sourceUrl !== null && step.sourceQuote !== null;
  if (step.sourceKind === "document" && step.sourceDocumentId) {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, step.sourceDocumentId));
    sourceAvailable = !!doc && await documentVisible(tx, ctx, doc);
  }
  const projected = {
    ...step,
    assignedUserId: await effectiveAssignment(tx, ctx, step),
    sourceQuote: sourceAvailable ? step.sourceQuote : null,
    sourceDocumentId: sourceAvailable ? step.sourceDocumentId : null,
    sourceLocator: sourceAvailable ? step.sourceLocator : null,
    sourceAvailable,
    sourceNotice: sourceAvailable ? null : step.sourceKind === "manual" ? dealCopy.sourceNotOnFile : dealCopy.sourceUnavailable,
  };
  if (isHousehold(ctx.role)) return projected;
  const { assignedUserId, createdByUserId, completedByUserId, ...safe } = projected;
  if (safe.countingConvention) {
    safe.countingConvention = Object.fromEntries(Object.entries(safe.countingConvention).filter(([key]) => key !== "inputs"));
  }
  const person = (id: string | null, role?: string) => {
    if (!id) return null;
    const known = ctx.people.get(id);
    return { name: known?.name ?? "Participant", role: role ?? known?.role ?? null };
  };
  return { ...safe, assignedTo: person(assignedUserId, step.ownerRole), createdBy: person(createdByUserId), completedBy: person(completedByUserId) };
}

export function projectDocument(ctx: Context, document: typeof documents.$inferSelect) {
  if (isHousehold(ctx.role)) return document;
  const { uploadedByUserId, ...safe } = document;
  const uploader = uploadedByUserId ? ctx.people.get(uploadedByUserId) : null;
  return { ...safe, uploadedBy: uploadedByUserId ? { name: uploader?.name ?? "Participant", role: uploader?.role ?? null } : null };
}

// Current role and assignment authority precede receipts and lifecycle state.
export async function stepActionPermission(tx: DomainTx, ctx: Context, step: Step, action: StepAction, assignment?: string | null) {
  if (action === "read") return { ok: true as const };
  if (!isHousehold(ctx.role)) {
    if (action === "edit" || action === "delete" || (assignment === undefined ? await effectiveAssignment(tx, ctx, step) : assignment) !== ctx.actor) return denied("forbidden");
  }
  return { ok: true as const };
}

// State checks run after receipt replay for commands, and immediately for direct
// access checks. A generated delete always requires removal after authorization.
export async function stepWriteAccess(tx: DomainTx, ctx: Context, step: Step, action: StepAction) {
  if (action === "read") return { ok: true as const };
  if (action === "delete") {
    const [origin] = await tx.select({ stepId: planStepOrigins.stepId }).from(planStepOrigins)
      .where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id)));
    if (origin) return denied("generated_step_requires_removal");
  }
  if (await stepReadOnlyReason(tx, ctx, step)) return denied("step_read_only");
  if (ctx.deal?.status === "terminated") return denied("illegal_transition");
  return { ok: true as const };
}

// Reuse one authorized context for mutation hints and direct guard calls.
export async function stepMutationAccess(tx: DomainTx, ctx: Context, step: Step, action: StepAction, assignment?: string | null) {
  const permission = await stepActionPermission(tx, ctx, step, action, assignment);
  return permission.ok ? stepWriteAccess(tx, ctx, step, action) : permission;
}

export async function stepAccess(tx: DomainTx, actor: string | null, searchId: string, stepId: string, action: StepAction, stale?: StaleSearches) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(stepId) || !uuidPattern.test(searchId)) return denied("not_found");
  // Scope first: the read-only caller must never provision a different legacy
  // search's Plan before discovering that this Step belongs elsewhere.
  const [found] = await tx.select({ dealId: steps.dealId }).from(steps)
    .innerJoin(plans, eq(plans.id, steps.planId))
    .where(and(eq(steps.id, stepId), eq(plans.searchId, searchId)));
  if (!found) return denied("not_found");
  const ctx = await planContext(tx, actor, searchId, found.dealId, stale);
  if (!ctx.ok) return ctx;
  const [step] = await tx.select().from(steps).where(eq(steps.id, stepId));
  if (!step || !await stepVisible(tx, ctx, step)) return denied("not_found");
  const permission = await stepMutationAccess(tx, ctx, step, action);
  if (!permission.ok) return permission;
  return { ok: true as const, ctx, step };
}
export async function documentAccess(tx: DomainTx, actor: string | null, searchId: string, documentId: string, action: DocumentAction, stale?: StaleSearches) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(documentId)) return denied("not_found");
  const [found] = await tx.select().from(documents).where(and(eq(documents.id, documentId), isNull(documents.deletedAt)));
  if (!found) return denied("not_found");
  const ctx = await planContext(tx, actor, searchId, found.dealId, stale);
  if (!ctx.ok) return ctx;
  const [doc] = await tx.select().from(documents).where(eq(documents.id, documentId));
  if (!doc || !await documentVisible(tx, ctx, doc)) return denied("not_found");
  if (action !== "read" && (!isHousehold(ctx.role) || (["grant", "revoke", "delete"].includes(action) && ctx.role !== "buyer"))) return denied("forbidden");
  return { ok: true as const, ctx, document: doc };
}
