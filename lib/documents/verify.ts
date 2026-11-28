import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { documentFiles, documentObjects, documentStorageReservations, documentUploads, documents, memberships, plans } from "../db/schema";
import { lockSearchFence } from "../data-rights/guards";
import { withContext } from "../deals/context";
import type { RejectionCode } from "../copy/documents";
import { docsCaps, lockDocsStorage } from "./caps";
import { checkPdf, type PdfCheck } from "./pdf/check";
import { refusalVersion, screenDocument } from "./refusal";
import { getDocumentStore } from "./store";

// docs/specs/documents.md § Direct upload and verification, steps 4–5, and § Content checks and
// duplicates (RLT-60a-2). The signed-in uploader asks Realti to check what they uploaded. The
// bytes are read straight from the store (never a cached not-found), counted, hashed and checked in
// a terminable worker outside any transaction; publication then rechecks everything under the Plan
// lock. Only Available files have bytes, page text or AI.
export const leaseMs = 60_000;
export const totalBudgetMs = 45_000;

export type CompleteResult =
  | { ok: true; documentId: string; outcome: "available" | "already_on_file"; textPdf: boolean }
  | { ok: false; code: "unauthenticated" | "not_found" | "checking" | "not_ready" | "file_service_unavailable" | "upload_expired" }
  | { ok: false; code: "rejected"; reason: RejectionCode };

type Hooks = { beforePublish?: () => Promise<void> };
let hooks: Hooks = {};
export function setVerifyHooksForTests(next: Hooks | null) { hooks = next ?? {}; }

function priorResult(intent: typeof documentUploads.$inferSelect): CompleteResult | null {
  if (intent.state === "available") {
    const duplicate = intent.outcome?.startsWith("duplicate:") ? intent.outcome.slice("duplicate:".length) : null;
    return { ok: true, documentId: duplicate ?? intent.documentId!, outcome: duplicate ? "already_on_file" : "available", textPdf: intent.outcome !== "available:textless" };
  }
  if (intent.state === "rejected") return { ok: false, code: "rejected", reason: (intent.outcome ?? "uncheckable") as RejectionCode };
  if (intent.state === "expired") return { ok: false, code: "upload_expired" };
  return null;
}

async function currentHouseholdRole(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], searchId: string, actor: string) {
  const [member] = await tx.select({ role: memberships.role }).from(memberships)
    .where(and(eq(memberships.searchId, searchId), eq(memberships.userId, actor), isNull(memberships.removedAt)));
  return member?.role === "buyer" || member?.role === "partner";
}

export async function completeDocumentUpload(actor: string | null, searchId: string, uploadId: string): Promise<CompleteResult> {
  if (!actor) return { ok: false, code: "unauthenticated" };
  if (!/^[0-9a-f-]{36}$/i.test(uploadId) || !/^[0-9a-f-]{36}$/i.test(searchId)) return { ok: false, code: "not_found" };
  const started = Date.now();
  const attemptId = crypto.randomUUID();

  // 1. Claim a lease. Repeats after an outcome return it without another read.
  const claim = await getDb().transaction(async tx => {
    const [intent] = await tx.select().from(documentUploads).where(eq(documentUploads.id, uploadId)).for("update");
    if (!intent || intent.uploaderUserId !== actor || !intent.documentId) return { ok: false as const, code: "not_found" as const };
    const [plan] = await tx.select({ searchId: plans.searchId }).from(plans).where(eq(plans.id, intent.planId));
    if (plan?.searchId !== searchId) return { ok: false as const, code: "not_found" as const };
    const prior = priorResult(intent);
    if (prior) return { ok: true as const, prior };
    if (!await lockSearchFence(tx, actor, searchId) || !await currentHouseholdRole(tx, searchId, actor)) return { ok: false as const, code: "not_found" as const };
    const [doc] = await tx.select().from(documents).where(eq(documents.id, intent.documentId));
    if (!doc || doc.deletedAt) return { ok: false as const, code: "not_found" as const };
    if (intent.state === "prepared") return { ok: false as const, code: "not_ready" as const };
    if (intent.state === "checking" && intent.leaseUntil && intent.leaseUntil.getTime() > Date.now()) return { ok: false as const, code: "checking" as const };
    // uploaded, token_issued (the provider's callback is missing; that is recoverable), or an expired lease.
    const reserved = await reserveRead(tx, intent, attemptId);
    if (!reserved) return { ok: false as const, code: "file_service_unavailable" as const };
    await tx.update(documentUploads).set({ state: "checking", attemptId, leaseUntil: new Date(Date.now() + leaseMs) }).where(eq(documentUploads.id, intent.id));
    return { ok: true as const, intent: { ...intent, state: "checking" } };
  });
  if (!claim.ok) return claim;
  if ("prior" in claim) return claim.prior!;
  const intent = claim.intent;

  // 2. Read uncached, outside any transaction, and bound the bytes to the declaration.
  let read: Awaited<ReturnType<ReturnType<typeof getDocumentStore>["read"]>>;
  try { read = await getDocumentStore().read(intent.objectPath, { useCache: false }); }
  catch { await releaseLease(intent.id, attemptId, intent.uploadedAt ? "uploaded" : "token_issued"); await settleRead(attemptId, "uncertain"); return { ok: false, code: "file_service_unavailable" }; }
  await settleRead(attemptId, "succeeded");
  if (!read) {
    // Not there yet: the browser may still be sending. Give the intent back for a later retry.
    await releaseLease(intent.id, attemptId, intent.uploadedAt ? "uploaded" : "token_issued");
    return { ok: false, code: "not_ready" };
  }
  let check: PdfCheck | { ok: false; code: "size_mismatch" };
  let sha256 = "";
  if (read.byteSize !== intent.declaredSize || read.byteSize > docsCaps.maxUploadBytes) check = { ok: false, code: "size_mismatch" };
  else {
    sha256 = createHash("sha256").update(read.body).digest("hex");
    // 3. Check in the terminable worker, within what's left of the 45-second budget.
    const remaining = totalBudgetMs - (Date.now() - started);
    check = remaining <= 0 ? { ok: false, code: "resource_limit" } : await checkPdf(read.body, { timeoutMs: Math.min(20_000, remaining) });
  }
  // 4. Screen the title and every readable page for underwriting and wire instructions.
  let rejection: RejectionCode | null = check.ok ? null : check.code;
  if (check.ok) {
    const [doc] = await getDb().select({ title: documents.title }).from(documents).where(eq(documents.id, intent.documentId!));
    rejection = screenDocument({ category: intent.category, title: doc?.title ?? "", pages: check.pages });
  }
  await hooks.beforePublish?.();

  // 5. Publish, or record the refusal, under the Plan lock after rechecking everything.
  return withContext(actor, searchId, intent.dealId, async (tx, ctx) => {
    const [current] = await tx.select().from(documentUploads).where(eq(documentUploads.id, intent.id)).for("update");
    // A late worker (its lease expired or another attempt took over) can't publish.
    if (!current || current.attemptId !== attemptId || current.state !== "checking" || !current.leaseUntil || current.leaseUntil.getTime() <= Date.now()) return { ok: false as const, code: "checking" as const };
    if (ctx.role !== "buyer" && ctx.role !== "partner") return { ok: false as const, code: "not_found" as const };
    const [doc] = await tx.select().from(documents).where(eq(documents.id, current.documentId!)).for("update");
    if (!doc || doc.deletedAt || doc.planId !== ctx.plan.id || doc.dealId !== current.dealId || doc.type !== current.category || doc.storageRef) return { ok: false as const, code: "not_found" as const };
    let [object] = await tx.select().from(documentObjects).where(eq(documentObjects.uploadId, current.id)).for("update");
    if (!object) [object] = await tx.insert(documentObjects).values({ id: crypto.randomUUID(), planId: current.planId, locator: current.objectPath, uploadId: current.id, uploadedAt: new Date(), state: "quarantined" }).returning();
    if (object.state !== "quarantined" || object.locator !== current.objectPath) return { ok: false as const, code: "not_found" as const };
    const now = new Date();

    if (rejection) {
      await tx.update(documentUploads).set({ state: "rejected", outcome: rejection, completedAt: now, leaseUntil: null }).where(eq(documentUploads.id, current.id));
      await tx.update(documentObjects).set({ state: "disposal_pending" }).where(eq(documentObjects.id, object.id));
      return { ok: false as const, code: "rejected" as const, reason: rejection };
    }
    if (!check.ok) return { ok: false as const, code: "rejected" as const, reason: "uncheckable" as const };

    // Deduplicate within the Plan: same exact scope, category and original hash.
    const [existing] = await tx.select({ id: documents.id }).from(documentFiles)
      .innerJoin(documents, eq(documents.id, documentFiles.documentId))
      .innerJoin(documentObjects, eq(documentObjects.id, documentFiles.objectId))
      .where(and(eq(documents.planId, ctx.plan.id), sql`${documents.dealId} is not distinct from ${current.dealId}`, eq(documents.type, current.category),
        isNull(documents.deletedAt), isNull(documentFiles.blockedAt), eq(documentObjects.state, "available"), eq(documentObjects.sha256, sha256)));
    if (existing) {
      await tx.update(documentUploads).set({ state: "available", outcome: `duplicate:${existing.id}`, completedAt: now, leaseUntil: null }).where(eq(documentUploads.id, current.id));
      await tx.update(documentObjects).set({ state: "disposal_pending" }).where(eq(documentObjects.id, object.id));
      // The empty placeholder made for this upload is retired; the existing Document is unchanged.
      await tx.update(documents).set({ deletedAt: now, updatedAt: now }).where(eq(documents.id, doc.id));
      return { ok: true as const, documentId: existing.id, outcome: "already_on_file" as const, textPdf: true };
    }

    const textPdf = check.pages.some(page => page.trim().length > 0);
    const version = `${check.checkVersion}+${refusalVersion}`;
    await tx.update(documentObjects).set({ state: "available", sha256, mimeType: "application/pdf", byteSize: read.byteSize, pageCount: check.pageCount, checkVersion: version, verifiedAt: now })
      .where(eq(documentObjects.id, object.id));
    await tx.update(documents).set({ storageRef: current.objectPath, mimeType: "application/pdf", byteSize: BigInt(read.byteSize), contentSha256: sha256, updatedAt: now })
      .where(eq(documents.id, doc.id));
    await tx.insert(documentFiles).values({ documentId: doc.id, objectId: object.id, checkVersion: version });
    await tx.update(documentUploads).set({ state: "available", outcome: textPdf ? "available" : "available:textless", completedAt: now, leaseUntil: null }).where(eq(documentUploads.id, current.id));
    await tx.update(documentStorageReservations).set({ outcome: "succeeded", settledAt: now })
      .where(and(eq(documentStorageReservations.mutationId, current.id), eq(documentStorageReservations.operation, "upload")));
    return { ok: true as const, documentId: doc.id, outcome: "available" as const, textPdf };
  }) as Promise<CompleteResult>;
}

// Verification reserves the store-read leg (bytes read from Blob, and the Fast Origin Transfer of a
// cache miss) and one simple operation, against the 30-day DOCS caps.
async function reserveRead(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], intent: typeof documentUploads.$inferSelect, attemptId: string) {
  await lockDocsStorage(tx);
  const rows = await tx.execute(sql`select coalesce(sum(store_read_bytes),0)::bigint as reads, coalesce(sum(origin_transfer_bytes),0)::bigint as origin,
      coalesce(sum(simple_ops),0)::int as simple from document_storage_reservations
    where created_at > now() - make_interval(days => ${docsCaps.windowDays}) and outcome <> 'released'`);
  const row = rows.rows[0] as Record<string, unknown> | undefined;
  const value = (key: string) => Number(row?.[key] ?? 0);
  if (value("reads") + intent.declaredSize > docsCaps.storeReadBytes || value("origin") + intent.declaredSize > docsCaps.originTransferBytes || value("simple") + 1 > docsCaps.simpleOps) return false;
  await tx.insert(documentStorageReservations).values({
    id: crypto.randomUUID(), operation: "verify", mutationId: attemptId, planId: intent.planId, objectId: null,
    storeReadBytes: intent.declaredSize, originTransferBytes: intent.declaredSize, simpleOps: 1, outcome: "reserved",
  });
  return true;
}

async function settleRead(attemptId: string, outcome: "succeeded" | "uncertain") {
  await getDb().update(documentStorageReservations).set({ outcome, settledAt: new Date() })
    .where(and(eq(documentStorageReservations.mutationId, attemptId), eq(documentStorageReservations.operation, "verify")));
}

async function releaseLease(uploadId: string, attemptId: string, back: "uploaded" | "token_issued") {
  await getDb().update(documentUploads).set({ state: back, leaseUntil: null })
    .where(and(eq(documentUploads.id, uploadId), eq(documentUploads.attemptId, attemptId), eq(documentUploads.state, "checking")));
}
