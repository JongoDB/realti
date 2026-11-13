import { and, eq, sql } from "drizzle-orm";
import { dealCopy } from "../copy/deals";
import { stepDocuments, user } from "../db/schema";
import type { DomainTx } from "../plans/commands";
import { isLightRole } from "../roles";
import { type Context, type Step, effectiveAssignment } from "./context";

export async function attachmentShare(tx: DomainTx, ctx: Context, step: Step) {
  const assigned = await effectiveAssignment(tx, ctx, step);
  const participant = assigned && isLightRole(step.ownerRole)
    ? ctx.active.find(p => p.userId === assigned && p.dealId === step.dealId && p.role === step.ownerRole) : null;
  if (!participant) return { participantId: null, sharingNotice: null };
  const [person] = await tx.select({ name: user.name }).from(user).where(eq(user.id, participant.userId));
  return { participantId: participant.id, sharingNotice: dealCopy.attachmentShared(person?.name?.trim() || "this participant") };
}
export async function rebindAttachments(tx: DomainTx, ctx: Context, step: Step) {
  const share = await attachmentShare(tx, ctx, step);
  const affected = await tx.update(stepDocuments).set({ sharedWithParticipantId: share.participantId }).where(and(eq(stepDocuments.stepId, step.id), sql`${stepDocuments.sharedWithParticipantId} is distinct from ${share.participantId}::uuid`)).returning();
  return { participantId: share.participantId, sharingNotice: affected.length ? share.sharingNotice : null, rebound: affected.length > 0 };
}
