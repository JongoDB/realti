import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { runSearchErasureWorker } from "./worker";

const recordSchema = z.object({
  id: z.uuid(), searchIdSnapshot: z.uuid(), mutationId: z.uuid(),
  requestedAt: z.iso.datetime(), purgeAfter: z.iso.datetime(),
  state: z.enum(["pending", "erasing", "cleanup_pending", "completed", "cancelled"]),
}).strict();
const ledgerSchema = z.object({ version: z.literal(1), exportedAt: z.iso.datetime(), records: z.array(recordSchema).max(10000) }).strict();
export type DeletionLedger = z.infer<typeof ledgerSchema>;
export class LedgerError extends Error { constructor() { super("Deletion ledger rejected; stop for owner review"); } }
export function parseDeletionLedger(input: unknown): DeletionLedger {
  try {
    if (Buffer.byteLength(JSON.stringify(input)) > 4 * 1024 * 1024) throw new LedgerError();
    const ledger = ledgerSchema.parse(input);
    const ids = new Set<string>();
    const activeTargets = new Set<string>();
    for (const record of ledger.records) {
      if (ids.has(record.id)) throw new LedgerError();
      ids.add(record.id);
      if (record.state !== "cancelled") {
        if (activeTargets.has(record.searchIdSnapshot)) throw new LedgerError();
        activeTargets.add(record.searchIdSnapshot);
      }
    }
    return ledger;
  } catch { throw new LedgerError(); }
}
export async function exportDeletionLedger(db: AppDatabase): Promise<DeletionLedger> {
  return db.transaction(async tx => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const records: DeletionLedger["records"] = [];
    let cursor: string | undefined;
    for (let page = 0; page <= 100; page++) {
      const rows = await tx.execute(sql`select id, search_id_snapshot, mutation_id,
          to_char(requested_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as requested_at,
          to_char(purge_after at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as purge_after,state
        from data_deletion_requests where target_kind = 'search' ${cursor ? sql`and id > ${cursor}::uuid` : sql``}
        order by id limit 100`);
      for (const row of rows.rows) records.push({
        id: String(row.id), searchIdSnapshot: String(row.search_id_snapshot), mutationId: String(row.mutation_id),
        requestedAt: String(row.requested_at), purgeAfter: String(row.purge_after),
        state: row.state as DeletionLedger["records"][number]["state"],
      });
      if (rows.rows.length < 100) return parseDeletionLedger({ version: 1, exportedAt: new Date().toISOString(), records });
      if (records.length >= 10000) throw new LedgerError(); // refuse truncation
      cursor = String(rows.rows.at(-1)!.id);
    }
    throw new LedgerError();
  });
}

/** Traffic must remain off around owner restore. Import obligations first;
 * erasure below is exclusively the same bounded worker used by production. */
export async function replayDeletionLedger({ db, authority, ledger: input, maxPages, budgetMs = 240000 }: {
  db: AppDatabase; authority: { origin: string; projectId: string }; ledger: unknown; maxPages?: number; budgetMs?: number;
}) {
  const ledger = parseDeletionLedger(input);
  const started = performance.now();
  const budget = Math.min(240000, Math.max(1, budgetMs));
  for (const record of [...ledger.records].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id))) {
    if (performance.now() - started >= budget - 100) return { code: "incomplete", pages: 0, rows: 0, erased: 0 };
    await db.transaction(async tx => {
      await tx.execute(sql`set local lock_timeout = '2s'`);
      await tx.execute(sql`set local statement_timeout = '10s'`);
      const runtime = await tx.execute(sql`select id from data_rights_runtime where id=1 and worker_origin=${authority.origin}
        and project_id=${authority.projectId} and (lease_expires_at is null or lease_expires_at <= clock_timestamp()) for update`);
      if (!runtime.rows.length) throw new LedgerError();
      await tx.execute(sql`select u.id from "user" u join searches s on s.owner_user_id=u.id where s.id=${record.searchIdSnapshot}::uuid for update of u`);
      const roots = await tx.execute(sql`select id, owner_user_id, deletion_request_id from searches where id=${record.searchIdSnapshot}::uuid for update`);
      const root = roots.rows[0];
      const existing = await tx.execute(sql`select id,search_id_snapshot,state,stage,purge_after from data_deletion_requests where id=${record.id}::uuid for update`);
      const old = existing.rows[0];
      if (old && old.search_id_snapshot !== record.searchIdSnapshot) throw new LedgerError();
      if (record.state === "cancelled") {
        if (old?.state === "pending") {
          await tx.execute(sql`update data_deletion_requests set state='cancelled',cancelled_at=clock_timestamp(),requester_user_id=null,
            requester_user_id_snapshot=null,lease_token=null,lease_expires_at=null where id=${record.id}::uuid`);
          await tx.execute(sql`update searches set deletion_request_id=null where id=${record.searchIdSnapshot}::uuid and deletion_request_id=${record.id}::uuid`);
        }
        return;
      }
      // No root means the restored database already satisfies this obligation.
      // Existing cleanup manifests remain intact and denied.
      if (!root) return;
      if (root.deletion_request_id && root.deletion_request_id !== record.id) {
        const other = await tx.execute(sql`select state from data_deletion_requests where id=${String(root.deletion_request_id)}::uuid for update`);
        if (other.rows[0]?.state !== "cancelled") throw new LedgerError();
      }
      // An independent active request cannot silently be replaced by a ledger.
      const conflicting = await tx.execute(sql`select id from data_deletion_requests where search_id_snapshot=${record.searchIdSnapshot}::uuid
        and id<>${record.id}::uuid and state in ('pending','erasing','cleanup_pending') limit 1 for update`);
      if (conflicting.rows.length) throw new LedgerError();
      // PostgreSQL microseconds are obligation boundaries. Never round them through Date.
      const requested = record.requestedAt, purge = record.purgeAfter;
      if (!old) {
        await tx.execute(sql`insert into data_deletion_requests
          (id,search_id,search_id_snapshot,requester_user_id,requester_user_id_snapshot,mutation_id,requested_at,purge_after,copy_version,state)
          values (${record.id}::uuid,${record.searchIdSnapshot}::uuid,${record.searchIdSnapshot}::uuid,${String(root.owner_user_id)},${String(root.owner_user_id)},
          ${record.mutationId}::uuid,${requested}::timestamptz,${purge}::timestamptz,'restore-ledger-v1','pending')`);
      } else {
        // Resume an interrupted replay; otherwise rewind the restored database
        // to manifest stages so restored objects cannot escape capture.
        const resume = old.state === "erasing" && old.stage !== "database_erased";
        const updated = await tx.execute(sql`update data_deletion_requests set search_id=${record.searchIdSnapshot}::uuid,
          purge_after=least(purge_after,${purge}::timestamptz),
          state=${resume ? "erasing" : "pending"}, stage=${resume ? String(old.stage) : "manifest_photos"},
          cursor=${resume ? sql`cursor` : sql`null`}, database_erased_at=null,completed_at=null,cancelled_at=null,
          lease_token=null,lease_expires_at=null,last_error=null where id=${record.id}::uuid
          and (lease_expires_at is null or lease_expires_at <= clock_timestamp()) returning id`);
        if (!updated.rows.length) throw new LedgerError();
      }
      await tx.execute(sql`update searches set deletion_request_id=${record.id}::uuid where id=${record.searchIdSnapshot}::uuid`);
    });
  }
  const outcome = await runSearchErasureWorker({ db, authority, maxPages, budgetMs: Math.max(1, budget - (performance.now() - started)) });
  if (outcome.code !== "ok") return outcome;
  // Never report successful restoration while an exported due target survives.
  for (let start = 0; start < ledger.records.length; start += 100) {
    const due = ledger.records.slice(start, start + 100).filter(record => record.state !== "cancelled");
    if (!due.length) continue;
    const survivors = await db.execute(sql`select s.id from searches s join data_deletion_requests r on r.id=s.deletion_request_id
      where s.id in (${sql.join(due.map(record => sql`${record.searchIdSnapshot}::uuid`), sql`, `)}) and r.purge_after<=clock_timestamp() limit 1`);
    if (survivors.rows.length) return { ...outcome, code: "incomplete" };
  }
  return outcome;
}
