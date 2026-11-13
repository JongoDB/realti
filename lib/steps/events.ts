import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { planEvents } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { logEvent } from "../log";
import type { DomainTx } from "../plans/commands";
import type { PlanEventName, PlanEventPayload } from "../plans/model";

export const mutationOptions = z.strictObject({
  mutationId: z.uuid().optional(), expectedVersion: z.string().optional(),
  note: z.string().trim().refine(value => [...value].length <= 1000).optional(),
});
// Opaque concurrency token from public identity and mutation time only.
// No hidden content, assignment identity or content digest enters this token.
export function stepVersion(step: Step) {
  return Buffer.from(`${step.id}:${step.updatedAt.toISOString()}`).toString("base64url");
}
export function nextStepUpdatedAt(step: Step, stamp: Date) {
  return new Date(Math.max(stamp.getTime(), step.updatedAt.getTime() + 1));
}
export function stepCommandResult(step: Step) {
  return { ok: true as const, stepId: step.id, status: step.status, completedAt: step.completedAt?.toISOString() ?? null,
    completedByUserId: step.completedByUserId, completedActorErased: step.completedActorErased, updatedAt: step.updatedAt.toISOString() };
}
export async function previousStepMutation(tx: DomainTx, ctx: Context, step: Step, mutationId: string, event: PlanEventName) {
  const [previous] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, mutationId)));
  if (!previous) return null;
  if (previous.actorUserId !== ctx.actor || previous.stepId !== step.id || (previous.event !== event && !(["step.reopened", "step.reset"].includes(event) && ["step.reopened", "step.reset"].includes(previous.event))) || !previous.payload.commandResult) return { ok: false as const, code: "validation" as const };
  return previous.payload.commandResult;
}
async function recordStepEvents(tx: DomainTx, ctx: Context, step: Step, mutationId: string, events: { event: PlanEventName; payload: Partial<PlanEventPayload> }[], stamp: Date) {
  const parentId = randomUUID();
  for (const [index, entry] of events.entries()) {
    await tx.insert(planEvents).values({ id: index === 0 ? parentId : randomUUID(), planId: ctx.plan.id, stepId: step.id, dealId: step.dealId,
      actorUserId: ctx.actor, actorRole: ctx.role, event: entry.event, createdAt: stamp,
      mutationId: index === 0 ? mutationId : null, parentEventId: index === 0 ? null : parentId,
      payload: { contextKey: `manual:${step.id}`, semanticKey: `manual:${step.id}`, ...entry.payload },
    });
  }
}

// Flush content-free diagnostics only after the database confirms COMMIT.
export async function withStepEvents<T>(work: (tx: DomainTx, record: (ctx: Context, step: Step, mutationId: string, events: Parameters<typeof recordStepEvents>[4], stamp: Date) => Promise<void>) => Promise<T>) {
  const pending: Parameters<typeof logEvent>[0][] = [];
  const result = await getDb().transaction(tx => work(tx, async (ctx, step, mutationId, events, stamp) => {
    await recordStepEvents(tx, ctx, step, mutationId, events, stamp);
    for (const entry of events) pending.push({ msg: "step command recorded", event: entry.event, planId: ctx.plan.id, stepId: step.id, mutationId });
  }));
  for (const entry of pending) logEvent(entry);
  return result;
}
export type StepEvents = Parameters<typeof recordStepEvents>[4];
