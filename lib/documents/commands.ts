import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { documentGrants, documents, stepDocuments } from "../db/schema";
import { documentAccess, stepAccess } from "../deals/access";
import { denied, uuidPattern, withContext } from "../deals/context";
import { attachmentShare } from "../deals/sharing";
import { isHousehold } from "../roles";

const metadata = z.strictObject({
  type: z.enum(["preapproval_letter", "buyer_agreement", "purchase_contract", "disclosure", "hoa_package", "condo_package", "inspection_report", "loan_estimate", "closing_disclosure"]),
  title: z.string().min(1).max(200),
  storageRef: z.string().min(1).refine(v => !/^[a-z][a-z0-9+.-]*:\/\//i.test(v), "Private opaque locator required").nullable().optional(),
  mimeType: z.string().min(1).nullable().optional(),
  byteSize: z.bigint().positive().max(9223372036854775807n).nullable().optional(),
  contentSha256: z.string().regex(/^[0-9a-fA-F]{64}$/).nullable().optional(),
});
const createSchema = metadata.extend({ dealId: z.uuid().nullable().default(null) });
export async function createDocument(actor: string | null, searchId: string, input: unknown) {
  const scope = input && typeof input === "object" && "dealId" in input ? input.dealId : null;
  if (scope !== null && scope !== undefined && typeof scope !== "string") return actor ? denied("not_found") : denied("unauthenticated");
  return withContext(actor, searchId, scope as string | null, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) return denied("validation");
    const [doc] = await tx.insert(documents).values({ ...parsed.data, planId: ctx.plan.id, uploadedByUserId: ctx.actor }).returning();
    return { ok: true as const, documentId: doc.id };
  });
}
export async function updateDocument(actor: string | null, searchId: string, documentId: string, input: unknown) {
  return getDb().transaction(async tx => {
    const r = await documentAccess(tx, actor, searchId, documentId, "edit");
    if (!r.ok) return r;
    const parsed = metadata.partial().safeParse(input);
    if (!parsed.success) return denied("validation");
    await tx.update(documents).set({ ...parsed.data, updatedAt: new Date() }).where(eq(documents.id, documentId));
    return { ok: true as const };
  });
}
export async function deleteDocument(actor: string | null, searchId: string, documentId: string) {
  return getDb().transaction(async tx => {
    const r = await documentAccess(tx, actor, searchId, documentId, "delete");
    if (!r.ok) return r;
    await tx.update(documents).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(documents.id, documentId));
    return { ok: true as const };
  });
}
export async function attachDocument(actor: string | null, searchId: string, stepId: string, documentId: string) {
  return getDb().transaction(async tx => {
    const step = await stepAccess(tx, actor, searchId, stepId, "edit");
    if (!step.ok) return step;
    const doc = await documentAccess(tx, actor, searchId, documentId, "attach");
    if (!doc.ok) return doc;
    if (step.step.planId !== doc.document.planId || step.step.dealId !== doc.document.dealId) return denied("not_found");
    const share = await attachmentShare(tx, step.ctx, step.step);
    await tx.insert(stepDocuments).values({ stepId, documentId, sharedWithParticipantId: share.participantId })
      .onConflictDoUpdate({ target: [stepDocuments.stepId, stepDocuments.documentId], set: { sharedWithParticipantId: share.participantId } });
    return { ok: true as const, sharingNotice: share.sharingNotice };
  });
}
export async function detachDocument(actor: string | null, searchId: string, stepId: string, documentId: string) {
  return getDb().transaction(async tx => {
    const step = await stepAccess(tx, actor, searchId, stepId, "edit");
    if (!step.ok) return step;
    const doc = await documentAccess(tx, actor, searchId, documentId, "detach");
    if (!doc.ok) return doc;
    if (step.step.planId !== doc.document.planId || step.step.dealId !== doc.document.dealId) return denied("not_found");
    await tx.delete(stepDocuments).where(and(eq(stepDocuments.stepId, stepId), eq(stepDocuments.documentId, documentId)));
    return { ok: true as const };
  });
}
async function changeGrant(actor: string | null, searchId: string, documentId: string, participantId: string, grant: boolean) {
  return getDb().transaction(async tx => {
    const r = await documentAccess(tx, actor, searchId, documentId, grant ? "grant" : "revoke");
    if (!r.ok) return r;
    if (!uuidPattern.test(participantId)) return denied("not_found");
    const participant = r.ctx.active.find(p => p.id === participantId && p.dealId === r.document.dealId);
    if (!participant || !r.document.dealId) return denied("not_found");
    if (grant) await tx.insert(documentGrants).values({ documentId, participantId, grantedByUserId: r.ctx.actor }).onConflictDoNothing();
    else await tx.delete(documentGrants).where(and(eq(documentGrants.documentId, documentId), eq(documentGrants.participantId, participantId)));
    return { ok: true as const };
  });
}
export const grantDocument = (actor: string | null, searchId: string, documentId: string, participantId: string) => changeGrant(actor, searchId, documentId, participantId, true);
export const revokeDocumentGrant = (actor: string | null, searchId: string, documentId: string, participantId: string) => changeGrant(actor, searchId, documentId, participantId, false);
