import { randomUUID, createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { planEvents } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { logEvent } from "../log";
import type { DomainTx } from "../plans/commands";
import type { PlanEventName, PlanEventPayload } from "../plans/model";

export const mutationOptions = z.strictObject({
  mutationId: z.uuid().optional(), expectedVersion: z.string().optional(),
  note: z.string().trim().refine(value => [...value].length <= 1000).optional(),
});
// A content token catches same-status edits, including changes within one millisecond.
// It is concurrency evidence only, never authorization, and contains no source text.
export function stepVersion(step: Step) {
  return createHash("sha256").update(JSON.stringify(step)).digest("hex");
}
export function stepCommandResult(step: Step) {
  return { ok: true as const, stepId: step.id, status: step.status, completedAt: step.completedAt?.toISOString() ?? null,
    completedByUserId: step.completedByUserId, completedActorErased: step.completedActorErased, updatedAt: step.updatedAt.toISOString() };
}
export async function previousStepMutation(tx: DomainTx, ctx: Context, step: Step, mutationId: string, event: PlanEventName) {
  const [previous] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, mutationId)));
  if (!previous) return null;
  if (previous.stepId !== step.id || (previous.event !== event && !(["step.reopened", "step.reset"].includes(event) && ["step.reopened", "step.reset"].includes(previous.event))) || !previous.payload.commandResult) return { ok: false as const, code: "validation" as const };
  return previous.payload.commandResult;
}
export async function recordStepEvents(tx: DomainTx, ctx: Context, step: Step, mutationId: string, events: { event: PlanEventName; payload: Partial<PlanEventPayload> }[], stamp: Date) {
  const parentId = randomUUID();
  for (const [index, entry] of events.entries()) {
    await tx.insert(planEvents).values({ id: index === 0 ? parentId : randomUUID(), planId: ctx.plan.id, stepId: step.id, dealId: step.dealId,
      actorUserId: ctx.actor, actorRole: ctx.role, event: entry.event, createdAt: stamp,
      mutationId: index === 0 ? mutationId : null, parentEventId: index === 0 ? null : parentId,
      payload: { contextKey: `manual:${step.id}`, semanticKey: `manual:${step.id}`, ...entry.payload },
    });
    logEvent({ msg: "step command recorded", event: entry.event, planId: ctx.plan.id, stepId: step.id, mutationId });
  }
}
