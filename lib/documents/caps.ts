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
// across all Plans, counting fresh prepared intents that could still become tokens.
export const uploaderUnconfirmedTokens = 3;
// Bytes all issued-but-unconfirmed tokens together may hold, across everyone. They stay reserved
// until the reconciler (60a-3) checks the store, so this keeps most of the 256 MiB for real uploads.
export const allUnconfirmedBytes = 64 * mib;

// The decision reads the ledger row only, never the deletable intent: a reservation that never got
// a token (token_issued_at null) is released 10 minutes after it was made, because without a token
// nothing can be written. Once a token was issued, bytes may arrive even after its window and the
// callback may never come, so the reservation counts until a store-checking reconciler releases it.
const neverTokenedExpired = sql`(r.operation = 'upload' and r.token_issued_at is null and r.created_at <= now() - interval '10 minutes')`;
const holdsBytes = sql`(r.outcome not in ('released','failed') and not ${neverTokenedExpired})`;
// The operations budget counts every reservation except uploads that never got a token.
const usedOperation = sql`(not (r.operation = 'upload' and r.token_issued_at is null))`;
// Tokens issued but not yet confirmed by the callback (intent erased or still token_issued).
const unconfirmed = sql`(r.operation = 'upload' and r.token_issued_at is not null and r.outcome = 'reserved'
    and not exists (select 1 from document_uploads u where u.id = r.mutation_id and u.state in ('uploaded','checking','available','rejected')))`;
const pendingUpload = sql`((u.state = 'prepared' and u.created_at > now() - interval '10 minutes') or (u.state = 'token_issued' and u.token_expires_at > now()))`;

export async function lockDocsStorage(tx: DomainTx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('realti-docs-storage'))`);
}

// How many intents a person holds that are, or can still become, unconfirmed tokens.
export async function uploaderOpenTokens(tx: DomainTx, uploaderId: string): Promise<number> {
  const rows = await tx.execute(sql`select count(*)::int as n from document_uploads u where u.uploader_user_id = ${uploaderId}
    and (u.state = 'token_issued' or (u.state = 'prepared' and u.created_at > now() - interval '10 minutes'))`);
  return Number((rows.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
}

// Unconfirmed tokens one Plan holds, counted from the ledger. Its Plan id is a plain snapshot that
// survives search erasure, so erasing a search can't reset this count.
export const planUnconfirmedTokens = 3;
export async function planUnconfirmed(tx: DomainTx, planId: string): Promise<number> {
  const rows = await tx.execute(sql`select count(*)::int as n from document_storage_reservations r where r.plan_id = ${planId}::uuid and ${unconfirmed}`);
  return Number((rows.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
}

export async function unconfirmedBytes(tx: DomainTx): Promise<number> {
  const rows = await tx.execute(sql`select coalesce(sum(r.storage_bytes), 0)::bigint as n from document_storage_reservations r where ${unconfirmed}`);
  return Number((rows.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
}

// Run inside the Plan-first transaction. One advisory lock serializes every DOCS reservation and
// token issue, so two requests can't both fit under the same remaining bytes or operations.
export async function checkUploadCaps(tx: DomainTx, planId: string, uploaderId: string, declaredSize: number): Promise<CapRefusal | null> {
  await lockDocsStorage(tx);
  const rows = await tx.execute(sql`select
      (select count(*) from documents d where d.plan_id = ${planId}::uuid and d.deleted_at is null and not exists (
         select 1 from document_uploads u where u.document_id = d.id and u.state = 'prepared' and u.token_issued_at is null
           and u.created_at <= now() - interval '10 minutes'))::int as plan_documents,
      (select count(*) from document_uploads u where u.plan_id = ${planId}::uuid and ${pendingUpload})::int as plan_pending,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where r.plan_id = ${planId}::uuid and ${holdsBytes})::bigint as plan_bytes,
      (select coalesce(sum(r.storage_bytes), 0) from document_storage_reservations r where ${holdsBytes})::bigint as all_bytes,
      (select coalesce(sum(r.advanced_ops), 0) from document_storage_reservations r
         where r.created_at > now() - make_interval(days => ${docsCaps.windowDays}) and ${usedOperation})::int as advanced_ops`);
  const row = rows.rows[0] as Record<string, unknown> | undefined;
  const value = (key: string) => Number(row?.[key] ?? 0);
  if (await uploaderOpenTokens(tx, uploaderId) >= uploaderUnconfirmedTokens) return "uploads_unconfirmed";
  if (value("plan_pending") >= planPendingUploads) return "plan_uploads_pending";
  if (value("plan_documents") >= docsCaps.planDocuments) return "plan_documents_full";
  if (value("plan_bytes") + declaredSize > docsCaps.planObjectBytes) return "plan_storage_full";
  if (value("all_bytes") + declaredSize > docsCaps.allObjectBytes || value("advanced_ops") + 1 > docsCaps.advancedOps) return "file_service_unavailable";
  return null;
}
