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

export type CapRefusal = "plan_documents_full" | "plan_storage_full" | "file_service_unavailable";

// Run inside the Plan-first transaction. One advisory lock serializes every DOCS reservation, so
// two requests can't both fit under the same remaining bytes. Pending and awaiting-disposal bytes
// count until a deletion is confirmed (the reservation is then released).
export async function checkUploadCaps(tx: DomainTx, planId: string, declaredSize: number): Promise<CapRefusal | null> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('realti-docs-storage'))`);
  const rows = await tx.execute(sql`select
      (select count(*) from documents where plan_id = ${planId}::uuid and deleted_at is null)::int as plan_documents,
      (select coalesce(sum(storage_bytes), 0) from document_storage_reservations
         where plan_id = ${planId}::uuid and outcome in ('reserved','succeeded','uncertain'))::bigint as plan_bytes,
      (select coalesce(sum(storage_bytes), 0) from document_storage_reservations
         where outcome in ('reserved','succeeded','uncertain'))::bigint as all_bytes,
      (select coalesce(sum(advanced_ops), 0) from document_storage_reservations
         where created_at > now() - make_interval(days => ${docsCaps.windowDays}))::int as advanced_ops`);
  const row = rows.rows[0] as Record<string, unknown> | undefined;
  const value = (key: string) => Number(row?.[key] ?? 0);
  if (value("plan_documents") >= docsCaps.planDocuments) return "plan_documents_full";
  if (value("plan_bytes") + declaredSize > docsCaps.planObjectBytes) return "plan_storage_full";
  if (value("all_bytes") + declaredSize > docsCaps.allObjectBytes || value("advanced_ops") + 1 > docsCaps.advancedOps) return "file_service_unavailable";
  return null;
}
