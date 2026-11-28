import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { documentObjects, documentStorageReservations, documentUploads, documents } from "../db/schema";
import { lockSearchFence } from "../data-rights/guards";
import { currentMember, denied, uuidPattern, withContext } from "../deals/context";
import { getEnv } from "../env-runtime";
import { isHousehold } from "../roles";
import { allUnconfirmedBytes, checkUploadCaps, docsCaps, lockDocsStorage, planUnconfirmed, planUnconfirmedTokens, unconfirmedBytes, uploaderUnconfirmedTokens } from "./caps";

// docs/specs/documents.md § Upload and refusal › Direct upload and verification, steps 1–3
// (RLT-60a-1). Bytes go from the browser straight to the private store with a one-path token;
// only small control JSON passes through Realti. Nothing here publishes a file: verification is
// 60a-2, and until it succeeds the Document has no storage metadata and no read.

export const documentCategories = ["preapproval_letter", "buyer_agreement", "purchase_contract", "disclosure", "hoa_package", "condo_package", "inspection_report", "loan_estimate", "closing_disclosure"] as const;
// The checkbox text the person confirms before a token is issued; its version is stored with the intent.
export const uploadConfirmationVersion = "docs-confirm-v1";
export const tokenWindowMs = 10 * 60 * 1000;

const prepareInput = z.strictObject({
  dealId: z.uuid().nullable().default(null),
  category: z.enum(documentCategories),
  title: z.string().trim().min(1).max(200).refine(title => !/[\u0000-\u001f\u007f]/.test(title), "plain text"),
  declaredSize: z.number().int().min(1),
  confirmed: z.literal(true),
});

export type PrepareResult =
  | { ok: true; documentId: string; uploadId: string; pathname: string; declaredSize: number }
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "validation" | "uploads_off" | "file_too_large" | "plan_documents_full" | "plan_storage_full" | "plan_uploads_pending" | "uploads_unconfirmed" | "file_service_unavailable" };

// Buyer and partner create the Document placeholder, the intent and the storage reservation
// together under the Plan lock. The path carries no name, address or hash.
export async function prepareDocumentUpload(actor: string | null, searchId: string, input: unknown): Promise<PrepareResult> {
  if (!getEnv().DOCS_UPLOADS_ENABLED) return { ok: false, code: "uploads_off" };
  const parsed = prepareInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation" };
  if (parsed.data.declaredSize > docsCaps.maxUploadBytes) return { ok: false, code: "file_too_large" };
  const { dealId, category, title, declaredSize } = parsed.data;
  return withContext(actor, searchId, dealId, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    if (dealId && !ctx.deal) return denied("not_found");
    const refused = await checkUploadCaps(tx, ctx.plan.id, ctx.actor, declaredSize);
    if (refused) return { ok: false as const, code: refused };
    const documentId = crypto.randomUUID(), uploadId = crypto.randomUUID();
    const pathname = `documents/${documentId}/${uploadId}.pdf`;
    await tx.insert(documents).values({ id: documentId, planId: ctx.plan.id, dealId, type: category, title, uploadedByUserId: ctx.actor });
    await tx.insert(documentUploads).values({
      id: uploadId, documentId, planId: ctx.plan.id, dealId, uploaderUserId: ctx.actor, objectPath: pathname, declaredSize, category,
      confirmationVersion: uploadConfirmationVersion, confirmedAt: new Date(), state: "prepared",
    });
    await tx.insert(documentStorageReservations).values({
      id: crypto.randomUUID(), operation: "upload", mutationId: uploadId, planId: ctx.plan.id, storageBytes: declaredSize, advancedOps: 1, outcome: "reserved",
    });
    return { ok: true as const, documentId, uploadId, pathname, declaredSize };
  }) as Promise<PrepareResult>;
}

const tokenPayload = z.strictObject({ uploadId: z.string().regex(uuidPattern) });
function readPayload(value: string | null | undefined) {
  try { const parsed = tokenPayload.safeParse(JSON.parse(value ?? "")); return parsed.success ? parsed.data : null; }
  catch { return null; }
}

export type TokenDecision =
  | { ok: true; options: { allowedContentTypes: ["application/pdf"]; maximumSizeInBytes: number; validUntil: number; addRandomSuffix: false; allowOverwrite: false; tokenPayload: string } }
  | { ok: false; code: "unauthenticated" | "not_found" | "validation" | "multipart_refused" | "uploads_off" | "uploads_unconfirmed" | "file_service_unavailable" };

// onBeforeGenerateToken for POST /api/documents/upload. The signed-in uploader gets one token for
// the exact path of a fresh, unexpired intent, while still a buyer or partner of a live search.
// The state change to token_issued is the once-only guard.
export async function authorizeDocumentToken(actor: string | null, pathname: string, clientPayload: string | null, multipart: boolean): Promise<TokenDecision> {
  if (!actor) return { ok: false, code: "unauthenticated" };
  if (!getEnv().DOCS_UPLOADS_ENABLED) return { ok: false, code: "uploads_off" };
  // SDK 2.8.1 has no token option that forbids multipart, so it is refused here.
  if (multipart) return { ok: false, code: "multipart_refused" };
  const payload = readPayload(clientPayload);
  if (!payload) return { ok: false, code: "validation" };
  return getDb().transaction(async tx => {
    const [intent] = await tx.select().from(documentUploads).where(and(
      eq(documentUploads.id, payload.uploadId), eq(documentUploads.objectPath, pathname), eq(documentUploads.uploaderUserId, actor),
      eq(documentUploads.state, "prepared"), gt(documentUploads.createdAt, new Date(Date.now() - tokenWindowMs)),
    )).for("update");
    if (!intent?.documentId) return { ok: false as const, code: "not_found" as const };
    // Reauthorize against the current role, search fence and Document scope.
    const [doc] = await tx.select().from(documents).where(eq(documents.id, intent.documentId));
    if (!doc || doc.deletedAt || doc.storageRef) return { ok: false as const, code: "not_found" as const };
    const searchRow = await tx.execute(sql`select p.search_id from plans p where p.id = ${intent.planId}::uuid`);
    const searchId = searchRow.rows[0]?.search_id as string | undefined;
    if (!searchId) return { ok: false as const, code: "not_found" as const };
    if (!await lockSearchFence(tx, actor, searchId)) return { ok: false as const, code: "not_found" as const };
    const member = await currentMember(tx, searchId, actor);
    if (member?.role !== "buyer" && member?.role !== "partner") return { ok: false as const, code: "not_found" as const };
    // Enforced where the token is issued, under the same lock as reservations: the person's
    // unconfirmed tokens, and everyone's unconfirmed bytes, stay bounded until the reconciler runs.
    await lockDocsStorage(tx);
    const held = await tx.execute(sql`select count(*)::int as n from document_uploads u where u.uploader_user_id = ${actor} and u.state = 'token_issued'`);
    if (Number((held.rows[0] as { n?: unknown } | undefined)?.n ?? 0) >= uploaderUnconfirmedTokens) return { ok: false as const, code: "uploads_unconfirmed" as const };
    if (await planUnconfirmed(tx, intent.planId) >= planUnconfirmedTokens) return { ok: false as const, code: "uploads_unconfirmed" as const };
    if (await unconfirmedBytes(tx) + intent.declaredSize > allUnconfirmedBytes) return { ok: false as const, code: "file_service_unavailable" as const };
    const now = new Date(), validUntil = now.getTime() + tokenWindowMs;
    await tx.update(documentUploads).set({ state: "token_issued", tokenIssuedAt: now, tokenExpiresAt: new Date(validUntil) })
      .where(and(eq(documentUploads.id, intent.id), eq(documentUploads.state, "prepared")));
    await tx.update(documentStorageReservations).set({ tokenIssuedAt: now })
      .where(and(eq(documentStorageReservations.mutationId, intent.id), eq(documentStorageReservations.operation, "upload")));
    return { ok: true as const, options: {
      allowedContentTypes: ["application/pdf"] as ["application/pdf"], maximumSizeInBytes: intent.declaredSize, validUntil,
      addRandomSuffix: false as const, allowOverwrite: false as const, tokenPayload: JSON.stringify({ uploadId: intent.id }),
    } };
  });
}

// onUploadCompleted: the SDK has already verified the provider's signature. Only the issued intent
// with this exact path moves to uploaded; anything else, and any repeat, changes nothing. The
// callback's MIME and size are not trusted: verification reads the bytes (60a-2).
// The quarantined object record is written in the same transaction. Unlike the intent, it survives a
// search's erasure, so bytes that arrived but were never verified can still be disposed of.
export async function recordDocumentUploadCompleted(event: { pathname: string; tokenPayload?: string | null }) {
  const payload = readPayload(event.tokenPayload);
  if (!payload) return { recorded: false };
  return getDb().transaction(async tx => {
    const now = new Date();
    const [updated] = await tx.update(documentUploads).set({ state: "uploaded", uploadedAt: now }).where(and(
      eq(documentUploads.id, payload.uploadId), eq(documentUploads.objectPath, event.pathname), eq(documentUploads.state, "token_issued"),
    )).returning();
    if (!updated) return { recorded: false };
    await tx.insert(documentObjects).values({
      id: crypto.randomUUID(), planId: updated.planId, locator: updated.objectPath, uploadId: updated.id, uploadedAt: now, state: "quarantined",
    }).onConflictDoNothing();
    return { recorded: true };
  });
}
