import "server-only";
import { captureBarrier, journalChange } from "../notifications/capture";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { documents, steps, planEvents, planStepOrigins } from "../db/schema";
import { stepAccess, projectStep, stepActionPermission, stepWriteAccess } from "../deals/access";
import { currentMember, denied, effectiveAssignment, withContext, type Context } from "../deals/context";
import { rebindAttachments } from "../deals/sharing";
import { type DomainTx, validDate } from "../plans/commands";
import { isHousehold } from "../roles";
import { mutationOptions, previousStepMutation, withStepEvents, currentStepVersion, stepCommandResult, nextStepUpdatedAt, type StepEvents } from "./events";

const nullableText = (max: number) => z.string().max(max).nullable().default(null);
const date = z.string().refine(validDate).nullable().default(null);
const fields = {
  title: z.string().min(1).max(200), reason: z.string().min(1).max(4000),
  domain: z.enum(["general", "financing", "title", "inspection", "insurance"]),
  ownerRole: z.enum(["buyer", "partner", "agent", "lender", "title", "attorney", "inspector", "insurance"]),
  assignedUserId: z.string().min(1).nullable().default(null), dueOn: date,
  sourceKind: z.enum(["manual", "state_rule", "document"]).default("manual"),
  sourceUrl: z.url({ protocol: /^https$/ }).max(2000).nullable().default(null),
  sourceQuote: nullableText(20000), sourceDocumentId: z.uuid().nullable().default(null),
  sourceLocator: nullableText(500), sourceRuleKey: nullableText(200), sourceRuleVersion: nullableText(200),
  countsFromKey: nullableText(200), countsFromOn: date,
  periodDays: z.number().int().min(0).max(3660).nullable().default(null),
  dayBasis: z.enum(["calendar", "business"]).nullable().default(null),
  countingConvention: z.record(z.string(), z.unknown()).nullable().default(null),
};
const contentSchema = z.strictObject(fields);
const createSchema = contentSchema.extend({ dealId: z.uuid().nullable().default(null) });
type Content = z.infer<typeof contentSchema>;
function sourceAndPeriodValid(v: Content, allowMissingDocument = false) {
  const period = [v.periodDays, v.dayBasis, v.countsFromKey];
  if (!period.every(x => x === null) && !period.every(x => x !== null)) return false;
  if (v.sourceKind === "manual") return (v.sourceUrl === null) === (v.sourceQuote === null) && v.sourceDocumentId === null && v.sourceRuleKey === null && v.sourceRuleVersion === null;
  if (v.sourceKind === "state_rule") return v.sourceUrl !== null && v.sourceQuote !== null && v.sourceRuleKey !== null && v.sourceRuleVersion !== null && v.sourceDocumentId === null;
  return (allowMissingDocument || v.sourceDocumentId !== null) && v.sourceQuote !== null && v.sourceUrl === null && v.sourceRuleKey === null && v.sourceRuleVersion === null;
}
async function validateLinks(tx: DomainTx, ctx: Context, content: Content, preserveArchivedSource = false) {
  const scope = ctx.deal?.id ?? null;
  if (content.assignedUserId) {
    const effective = await effectiveAssignment(tx, ctx, { ...content, planId: ctx.plan.id, dealId: scope } as typeof steps.$inferSelect);
    if (!effective) {
      const member = await currentMember(tx, ctx.searchId, content.assignedUserId);
      const participant = scope && ctx.active.some(p => p.dealId === scope && p.userId === content.assignedUserId);
      return denied(member || participant ? "validation" : "not_found");
    }
  }
  if (content.sourceDocumentId) {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, content.sourceDocumentId));
    if (!doc || (doc.deletedAt && !preserveArchivedSource) || doc.planId !== ctx.plan.id || doc.dealId !== scope) return denied("not_found");
  }
  return { ok: true as const };
}
export async function createStep(actor: string | null, searchId: string, input: unknown) {
  // Authorize before reporting malformed fields. Read only the scope here.
  const scope = input && typeof input === "object" && "dealId" in input ? input.dealId : null;
  if (scope !== null && scope !== undefined && typeof scope !== "string") return actor ? denied("not_found") : denied("unauthenticated");
  return withContext(actor, searchId, scope as string | null, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    if (ctx.deal?.status === "terminated") return denied("illegal_transition");
    const parsed = createSchema.safeParse(input);
    if (!parsed.success || !sourceAndPeriodValid(parsed.data)) return denied("validation");
    const links = await validateLinks(tx, ctx, parsed.data);
    if (!links.ok) return links;
    const [step] = await tx.insert(steps).values({ ...parsed.data, planId: ctx.plan.id, createdByUserId: ctx.actor }).returning();
    await journalChange(tx, await captureBarrier(tx), { searchId, kind: "step.created", originId: step.id, actorUserId: ctx.actor, stepId: step.id });
    return { ok: true as const, stepId: step.id };
  });
}
export async function updateStep(actor: string | null, searchId: string, stepId: string, patch: unknown, options: unknown = {}) {
  return withStepEvents(async (tx, record) => {
    const access = await stepAccess(tx, actor, searchId, stepId, "read");
    if (!access.ok) return access;
    const permission = await stepActionPermission(tx, access.ctx, access.step, "edit");
    if (!permission.ok) return permission;
    const opts = mutationOptions.omit({ note: true }).safeParse(options);
    if (!opts.success) return denied("validation");
    if (opts.data.mutationId) {
      const [event] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, access.ctx.plan.id), eq(planEvents.mutationId, opts.data.mutationId)));
      if (event) return event.actorUserId === access.ctx.actor && event.payload.commandResult && event.stepId === stepId && ["step.edited", "step.assignment_changed", "step.date_changed"].includes(event.event)
        ? { ok: true as const, stepId, sharingNotice: null } : denied("validation");
    }
    const writable = await stepWriteAccess(tx, access.ctx, access.step, "edit");
    if (!writable.ok) return writable;
    if (opts.data.mutationId && opts.data.expectedVersion === undefined) return denied("validation");
    if (opts.data.expectedVersion !== undefined && opts.data.expectedVersion !== await currentStepVersion(tx, access.ctx, access.step)) return { ok: false as const, code: "stale_step" as const };
    const partial = contentSchema.partial().safeParse(patch);
    if (!partial.success) return denied("validation");
    // Zod defaults are for creation. A partial edit must preserve every omitted field.
    const changes = Object.fromEntries(Object.entries(partial.data).filter(([key]) => Object.hasOwn(patch as object, key)));
    const [origin] = await tx.select({ stepId: planStepOrigins.stepId }).from(planStepOrigins)
      .where(and(eq(planStepOrigins.stepId, stepId), eq(planStepOrigins.planId, access.ctx.plan.id)));
    if (origin) {
      const countingFields = ["countsFromOn", "countsFromKey", "periodDays", "dayBasis", "countingConvention"];
      // Only Confirm date may publish generated arithmetic. Explicit household
      // dates retain their own event/provenance and clear operative derivation.
      if (countingFields.some(key => Object.hasOwn(changes, key) && changes[key] !== null)) return denied("validation");
      if (Object.hasOwn(changes, "dueOn")) for (const key of countingFields) changes[key] = null;
    }
    const sourceChanged = Object.keys(changes).some(key => key.startsWith("source"));
    const previous = contentSchema.parse(Object.fromEntries(Object.keys(fields).map(k => [k, access.step[k as keyof typeof access.step]])));
    const parsed = contentSchema.safeParse({ ...previous, ...changes });
    if (!parsed.success || !sourceAndPeriodValid(parsed.data, access.step.sourceKind === "document" && access.step.sourceDocumentId === null && !sourceChanged)) return denied("validation");
    const links = await validateLinks(tx, access.ctx, parsed.data, !sourceChanged);
    if (!links.ok) return links;
    const changedFields = Object.keys(changes).filter(key => JSON.stringify(access.step[key as keyof typeof access.step]) !== JSON.stringify(parsed.data[key as keyof Content]));
    const assignmentRequested = "assignedUserId" in changes || "ownerRole" in changes;
    if (assignmentRequested) await tx.select({ id: steps.id }).from(steps).where(eq(steps.id, stepId)).for("update");
    const share = assignmentRequested ? await rebindAttachments(tx, access.ctx, { ...access.step, ...parsed.data }) : null;
    if (!changedFields.length && !share?.rebound) return { ok: true as const, stepId, sharingNotice: null };
    const stamp = new Date();
    const [step] = await tx.update(steps).set({ ...parsed.data, updatedAt: nextStepUpdatedAt(access.step, stamp) }).where(eq(steps.id, stepId)).returning();
    const sharingNotice = share?.sharingNotice ?? null;
    const assignment = share?.rebound ? Object.keys(changes).filter(key => ["assignedUserId", "ownerRole"].includes(key)) : changedFields.filter(key => ["assignedUserId", "ownerRole"].includes(key));
    const dates = changedFields.filter(key => ["dueOn", "countsFromKey", "countsFromOn", "periodDays", "dayBasis", "countingConvention"].includes(key));
    const edited = changedFields.filter(key => !assignment.includes(key) && !dates.includes(key));
    const events: StepEvents = [];
    if (edited.length) {
      const sourceReference = (value: Content) => ({ kind: value.sourceKind, url: value.sourceUrl, documentId: value.sourceDocumentId, ruleKey: value.sourceRuleKey, ruleVersion: value.sourceRuleVersion });
      events.push({ event: "step.edited", payload: { fields: edited, ...(sourceChanged ? { sourceReferences: { old: sourceReference(previous), new: sourceReference(parsed.data) } } : {}) } });
    }
    if (assignment.length) events.push({ event: "step.assignment_changed", payload: { fields: assignment, oldAssignment: { role: access.step.ownerRole, userId: access.step.assignedUserId }, newAssignment: { role: step.ownerRole, userId: step.assignedUserId } } });
    if (dates.length) events.push({ event: "step.date_changed", payload: { fields: dates, oldDate: access.step.dueOn, newDate: step.dueOn,
      // An explicit household override can keep the civil date while clearing
      // its rule derivation; changed field names alone cannot express that intent.
      ...(origin && Object.hasOwn(changes, "dueOn") ? { manualDateIntent: true } : {}),
      oldDerivation: { countsFromKey: access.step.countsFromKey, countsFromOn: access.step.countsFromOn, periodDays: access.step.periodDays, dayBasis: access.step.dayBasis, countingConvention: access.step.countingConvention },
      newDerivation: { countsFromKey: step.countsFromKey, countsFromOn: step.countsFromOn, periodDays: step.periodDays, dayBasis: step.dayBasis, countingConvention: step.countingConvention },
    } });
    if (share?.participantId && sharingNotice) events[0].payload.sharing = { shared: true, participantId: share.participantId };
    events[0].payload.commandResult = stepCommandResult(step);
    await record(access.ctx, step, opts.data.mutationId ?? randomUUID(), events, stamp);
    return { ok: true as const, stepId, sharingNotice };
  });
}
export async function deleteStep(actor: string | null, searchId: string, stepId: string) {
  return getDb().transaction(async tx => {
    const access = await stepAccess(tx, actor, searchId, stepId, "delete");
    if (!access.ok) return access;
    await tx.delete(steps).where(eq(steps.id, stepId));
    return { ok: true as const };
  });
}
export async function transitionStep(actor: string | null, searchId: string, stepId: string, action: "start" | "complete" | "reopen", options: unknown = {}) {
  return withStepEvents(async (tx, record) => {
    const access = await stepAccess(tx, actor, searchId, stepId, "read");
    if (!access.ok) return access;
    const { step, ctx } = access;
    const permission = await stepActionPermission(tx, ctx, step, action);
    if (!permission.ok) return permission;
    if (!["start", "complete", "reopen"].includes(action)) return denied("validation");
    const identity = mutationOptions.pick({ mutationId: true }).safeParse(
      options && typeof options === "object" ? { mutationId: "mutationId" in options ? options.mutationId : undefined } : null,
    );
    if (!identity.success) return denied("validation");
    const event = action === "complete" ? "step.completed" : action === "start" ? "step.started" : step.status === "in_progress" ? "step.reset" : "step.reopened";
    if (identity.data.mutationId) {
      // Reopen retries must still find the original reset event after status became todo.
      const previous = await previousStepMutation(tx, ctx, step, identity.data.mutationId, event);
      if (previous) {
        if (!previous.ok) return previous;
        return { ok: true as const, step: await projectStep(tx, ctx, { ...step, status: previous.status, updatedAt: new Date(previous.updatedAt), completedByUserId: previous.completedByUserId, completedActorErased: previous.completedActorErased, completedAt: previous.completedAt ? new Date(previous.completedAt) : null }) };
      }
    }
    const writable = await stepWriteAccess(tx, ctx, step, action);
    if (!writable.ok) return writable;
    const parsed = mutationOptions.safeParse(options);
    if (!parsed.success) return denied("validation");
    if (parsed.data.expectedVersion !== undefined && parsed.data.expectedVersion !== await currentStepVersion(tx, ctx, step)) return { ok: false as const, code: "stale_step" as const };
    const next = action === "start" && step.status === "todo" ? "in_progress"
      : action === "complete" && ["todo", "in_progress"].includes(step.status) ? "done"
      : action === "reopen" && (step.status === "done" || (step.status === "in_progress" && isHousehold(ctx.role))) ? "todo" : null;
    if (!next) return denied("illegal_transition");
    if (next === "done" && isHousehold(ctx.role) && !isHousehold(step.ownerRole) && !parsed.data.note) return denied("validation");
    const stamp = new Date();
    const [changed] = await tx.update(steps).set({ status: next, completedAt: next === "done" ? stamp : null, completedByUserId: next === "done" ? ctx.actor : null, completedActorErased: false, updatedAt: nextStepUpdatedAt(step, stamp) })
      .where(and(eq(steps.id, stepId), eq(steps.status, step.status))).returning();
    if (!changed) return denied("illegal_transition");
    await record(ctx, changed, parsed.data.mutationId ?? randomUUID(), [{ event, payload: {
      status: next, ownerRole: step.ownerRole, ...(parsed.data.note ? { note: parsed.data.note } : {}),
      commandResult: stepCommandResult(changed),
    } }], stamp);
    return { ok: true as const, step: await projectStep(tx, ctx, changed) };
  });
}
