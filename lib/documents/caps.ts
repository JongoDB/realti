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

export type CapRefusal = "plan_documents_full" | "plan_storage_full" | "plan_uploads_pending" | "file_service_unavailable";

// Pending uploads one Plan may hold at once. Each expires after its 10-minute token window.
export const planPendingUploads = 5;

// A reservation holds capacity only while its upload can still happen or its bytes exist:
//  - prepared, within the 10-minute window;
//  - token issued, until the token expires;
//  - uploaded, being checked, or published;
//  - or settled as succeeded or uncertain (bytes may exist until a deletion is confirmed).
// An abandoned intent stops counting once its window passes, so nobody can hold the shared quota
// by preparing uploads they never send. Expired intents also don't count as operations.
const liveReservation = sql`(r.outcome in ('succeeded','uncertain') or (r.outcome = 'reserved' and (
    r.operation <> 'upload' or exists (select 1 from document_uploads u where u.id = r.mutation_id and (
      u.state in ('uploaded','checking','available')
      or (u.state = 'prepared' and u.created_at > now() - interval '10 minutes')
      or (u.state = 'token_issued' and u.token_expires_at > now()))))))`;

// Run inside the Plan-first transaction. One advisory lock serializes every DOCS reservation, so
// two requests can't both fit under the same remaining bytes.
export async function checkUploadCaps(tx: DomainTx, planId: string, declaredSize: number): Promise<CapRefusal | null> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('realti-docs-storage'))`);
  const rows = await tx.execute(sql`select
      (select count(*) from documents where plan_id = ${planId}::uuid and deleted_at is null and (storage_ref is not null or exists (
         select 1 from document_uploads u where u.document_id = documents.id and (u.state in ('uploaded','checking','available')
           or (u.state = 'prepared' and u.created_at > now() - interval '10 minutes') or (u.state = 'token_issued' and u.token_expires_at > now())))
         or not exists (select 1 from document_uploads u where u.document_id = documents.id)))::int as plan_documents,
      (select count(*) from document_uploads u where u.plan_id = ${planId}::uuid and (
         (u.state = 'prepared' and u.created_at > now() - interval '10 minutes') or (u.state = 'token_issued' and u.token_expires_at > now())))::int as plan_pending,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where r.plan_id = ${planId}::uuid and ${liveReservation})::bigint as plan_bytes,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where ${liveReservation})::bigint as all_bytes,
      (select coalesce(sum(r.advanced_ops), 0) from document_storage_reservations r
         where r.created_at > now() - make_interval(days => ${docsCaps.windowDays}) and ${liveReservation})::int as advanced_ops`);
  const row = rows.rows[0] as Record<string, unknown> | undefined;
  const value = (key: string) => Number(row?.[key] ?? 0);
  if (value("plan_pending") >= planPendingUploads) return "plan_uploads_pending";
  if (value("plan_documents") >= docsCaps.planDocuments) return "plan_documents_full";
  if (value("plan_bytes") + declaredSize > docsCaps.planObjectBytes) return "plan_storage_full";
  if (value("all_bytes") + declaredSize > docsCaps.allObjectBytes || value("advanced_ops") + 1 > docsCaps.advancedOps) return "file_service_unavailable";
  return null;
}
