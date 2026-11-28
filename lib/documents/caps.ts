import "server-only";
import { sql } from "drizzle-orm";
import type { DomainTx } from "../plans/commands";

// docs/specs/documents.md § Storage at $0. Caps stay well below Vercel Hobby's limits, because
// exceeding them blocks Blob (and uploaded home photos) for 30 days. One database serves beta and
// production, so the global totals below cover both environments.
export const mib = 1024 * 1024;
export const docsCaps = {
  maxUploadBytes: 20 * mib,
  planDocuments: 100,
  planObjectBytes: 128 * mib,
  allObjectBytes: 256 * mib,
  windowDays: 30,
  advancedOps: 200,
  simpleOps: 1000,
  storeReadBytes: 0.5 * 1000 ** 3,
  browserBytes: 0.5 * 1000 ** 3,
  originTransferBytes: 1000 ** 3,
} as const;

export type CapRefusal = "plan_documents_full" | "plan_storage_full" | "plan_uploads_pending" | "uploads_unconfirmed" | "file_service_unavailable";

// Pending uploads one Plan may hold at once.
export const planPendingUploads = 5;
// Tokens one person may hold that were issued but never confirmed by the provider's callback,
// across all Plans. Each holds its reservation until the reconciler (60a-3) confirms the bytes are
// absent, so this bounds what one account can tie up.
export const uploaderUnconfirmedTokens = 3;

// A reservation stops holding capacity only when no bytes can exist for it:
//  - an upload intent that never got a token, once its 10-minute window has passed (without a
//    token nothing can be written);
//  - or a reservation settled as released or failed.
// Once a token was issued, bytes may arrive even after the token's window, and the completion
// callback may never come. Those reservations keep counting until a reconciler that checks the
// store confirms absence and releases them (60a-3).
const neverTokened = sql`(r.operation = 'upload' and exists (select 1 from document_uploads u
    where u.id = r.mutation_id and u.state = 'prepared' and u.token_issued_at is null))`;
const holdsBytes = sql`(r.outcome not in ('released','failed') and not (${neverTokened} and exists (
    select 1 from document_uploads u where u.id = r.mutation_id and u.created_at <= now() - interval '10 minutes')))`;
// The operations budget counts every reservation that could have reached the provider: all of
// them except upload intents that never got a token.
const usedOperation = sql`(not ${neverTokened})`;
const pendingUpload = sql`((u.state = 'prepared' and u.created_at > now() - interval '10 minutes') or (u.state = 'token_issued' and u.token_expires_at > now()))`;

// Run inside the Plan-first transaction. One advisory lock serializes every DOCS reservation, so
// two requests can't both fit under the same remaining bytes or operations.
export async function checkUploadCaps(tx: DomainTx, planId: string, uploaderId: string, declaredSize: number): Promise<CapRefusal | null> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('realti-docs-storage'))`);
  const rows = await tx.execute(sql`select
      (select count(*) from documents d where d.plan_id = ${planId}::uuid and d.deleted_at is null and not exists (
         select 1 from document_uploads u where u.document_id = d.id and u.state = 'prepared' and u.token_issued_at is null
           and u.created_at <= now() - interval '10 minutes'))::int as plan_documents,
      (select count(*) from document_uploads u where u.plan_id = ${planId}::uuid and ${pendingUpload})::int as plan_pending,
      (select count(*) from document_uploads u where u.uploader_user_id = ${uploaderId} and u.state = 'token_issued')::int as unconfirmed,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where r.plan_id = ${planId}::uuid and ${holdsBytes})::bigint as plan_bytes,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where ${holdsBytes})::bigint as all_bytes,
      (select coalesce(sum(r.advanced_ops), 0) from document_storage_reservations r
         where r.created_at > now() - make_interval(days => ${docsCaps.windowDays}) and ${usedOperation})::int as advanced_ops`);
  const row = rows.rows[0] as Record<string, unknown> | undefined;
  const value = (key: string) => Number(row?.[key] ?? 0);
  if (value("unconfirmed") >= uploaderUnconfirmedTokens) return "uploads_unconfirmed";
  if (value("plan_pending") >= planPendingUploads) return "plan_uploads_pending";
  if (value("plan_documents") >= docsCaps.planDocuments) return "plan_documents_full";
  if (value("plan_bytes") + declaredSize > docsCaps.planObjectBytes) return "plan_storage_full";
  if (value("all_bytes") + declaredSize > docsCaps.allObjectBytes || value("advanced_ops") + 1 > docsCaps.advancedOps) return "file_service_unavailable";
  return null;
}
