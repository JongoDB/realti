import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { documents, steps } from "../db/schema";
import { stepAccess, projectStep } from "../deals/access";
import { currentMember, denied, effectiveAssignment, withContext, type Context } from "../deals/context";
import { rebindAttachments } from "../deals/sharing";
import { type DomainTx, validDate } from "../plans/commands";
import { isHousehold } from "../roles";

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
    return { ok: true as const, stepId: step.id };
  });
}
export async function updateStep(actor: string | null, searchId: string, stepId: string, patch: unknown) {
  return getDb().transaction(async tx => {
    const access = await stepAccess(tx, actor, searchId, stepId, "edit");
    if (!access.ok) return access;
    const partial = contentSchema.partial().safeParse(patch);
    if (!partial.success) return denied("validation");
    // Zod defaults are for creation. A partial edit must preserve every omitted field.
    const changes = Object.fromEntries(Object.entries(partial.data).filter(([key]) => Object.hasOwn(patch as object, key)));
    const sourceChanged = Object.keys(changes).some(key => key.startsWith("source"));
    const previous = contentSchema.parse(Object.fromEntries(Object.keys(fields).map(k => [k, access.step[k as keyof typeof access.step]])));
    const parsed = contentSchema.safeParse({ ...previous, ...changes });
    if (!parsed.success || !sourceAndPeriodValid(parsed.data, access.step.sourceKind === "document" && access.step.sourceDocumentId === null && !sourceChanged)) return denied("validation");
    const links = await validateLinks(tx, access.ctx, parsed.data, !sourceChanged);
    if (!links.ok) return links;
    const [step] = await tx.update(steps).set({ ...parsed.data, updatedAt: new Date() }).where(eq(steps.id, stepId)).returning();
    const sharingNotice = "assignedUserId" in changes || "ownerRole" in changes ? await rebindAttachments(tx, access.ctx, step) : null;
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
export async function transitionStep(actor: string | null, searchId: string, stepId: string, action: "start" | "complete" | "reopen") {
  return getDb().transaction(async tx => {
    const access = await stepAccess(tx, actor, searchId, stepId, action);
    if (!access.ok) return access;
    const { step, ctx } = access;
    const next = action === "start" && step.status === "todo" ? "in_progress"
      : action === "complete" && ["todo", "in_progress"].includes(step.status) ? "done"
      : action === "reopen" && (step.status === "done" || (step.status === "in_progress" && isHousehold(ctx.role))) ? "todo" : null;
    if (!next) return denied("illegal_transition");
    const [changed] = await tx.update(steps).set({ status: next, completedAt: next === "done" ? new Date() : null, completedByUserId: next === "done" ? ctx.actor : null, completedActorErased: false, updatedAt: new Date() })
      .where(and(eq(steps.id, stepId), eq(steps.status, step.status))).returning();
    if (!changed) return denied("illegal_transition");
    return { ok: true as const, step: await projectStep(tx, ctx, changed) };
  });
}
