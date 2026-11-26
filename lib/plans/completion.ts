import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { stepReadOnlyReason, type StepReadOnlyReason } from "./lifecycle";
import { getDb } from "../db/client";
import type { DomainTx } from "./commands";
import { planEvents } from "../db/schema";
import { stepAccess, stepMutationAccess } from "../deals/access";
import { denied, effectiveAssignment } from "../deals/context";
import { isHousehold, workspaceRoleLabels, type WorkspaceRole } from "../roles";
import { stepVersion, stepHistoryEvents } from "../steps/events";

export type StepHistoryEntry = {
  event: string; at: string; actor: string; actorRole: string; ownerRole: string | null;
  note: string | null; status: string | null; fields: string[];
};
export type CompletionView = {
  stepId: string; title: string; status: string; version: string;
  ownerRole: string; ownerLabel: string; requiresNote: boolean; canChange: boolean; canReset: boolean; readOnlyReason?: StepReadOnlyReason | null;
  completed: { actor: string; at: string; ownerRole: string } | null;
  history: StepHistoryEntry[];
};

// One read transaction rechecks Step visibility. Supplying stale to CORE uses its
// read path without running revocation repair. An existing Step already has a Plan.
// Return an allowlisted history DTO: no account IDs, facts, document text or hashes.
export async function readStepCompletion(actor: string | null, searchId: string, stepId: string) {
  if (!actor) return denied("unauthenticated");
  return getDb().transaction(tx => readStepCompletionInTransaction(tx, actor, searchId, stepId), { isolationLevel: "repeatable read", accessMode: "read only" });
}

// Internal composition seam: the caller supplies its read-only snapshot. Keep
// authorization, projection and history policy identical to the public reader.
export async function readStepCompletionInTransaction(tx: DomainTx, actor: string | null, searchId: string, stepId: string) {
  if (!actor) return denied("unauthenticated");
  const access = await stepAccess(tx, actor, searchId, stepId, "read", new Set());
  if (!access.ok) return access;
  const { step, ctx } = access;
  const household = isHousehold(ctx.role);
  const assignment = await effectiveAssignment(tx, ctx, step);
  const mutation = await stepMutationAccess(tx, ctx, step, step.status === "done" ? "reopen" : "complete", assignment);
  const events = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.stepId, step.id)))
    .orderBy(asc(planEvents.createdAt), sql`coalesce(${planEvents.parentEventId}, ${planEvents.id})`, sql`case when ${planEvents.parentEventId} is null then 0 else 1 end`, asc(planEvents.id));
  const person = (id: string | null, erased: boolean) => erased || !id ? "Former member" : ctx.people.get(id)?.name ?? "Member";
  const label = workspaceRoleLabels[step.ownerRole as WorkspaceRole];
  const roleLabel = (role: string) => workspaceRoleLabels[role as WorkspaceRole] ?? "Owner";
  const visibleEvents = events.filter(event => stepHistoryEvents.includes(event.event));
  const view: CompletionView = {
    stepId: step.id, title: step.title, status: step.status, version: stepVersion(step, visibleEvents.length, assignment !== null),
    ownerRole: step.ownerRole, ownerLabel: assignment ? ctx.people.get(assignment)?.name ?? label : label,
    requiresNote: household && !isHousehold(step.ownerRole),
    canChange: mutation.ok, canReset: household && mutation.ok, readOnlyReason: await stepReadOnlyReason(tx, ctx, step),
    completed: step.completedAt ? { actor: person(step.completedByUserId, step.completedActorErased), at: step.completedAt.toISOString(), ownerRole: roleLabel(events.findLast(event => event.event === "step.completed")?.payload.ownerRole ?? step.ownerRole) } : null,
    history: visibleEvents.filter(e => e.event !== "step.edited" || e.payload.fields?.length !== 0).map(e => ({ event: e.event, at: e.createdAt.toISOString(), actor: person(e.actorUserId, e.actorErased), actorRole: e.actorRole,
      ownerRole: e.payload.ownerRole ? roleLabel(e.payload.ownerRole) : null, note: e.payload.note ?? null, status: e.payload.status ?? null, fields: e.payload.fields ?? [] })),
  };
  return { ok: true as const, view };
}
