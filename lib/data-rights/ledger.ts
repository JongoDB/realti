import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { runSearchErasureWorker } from "./worker";
import { erasureStages } from "./erasure";
import { pgUuidPattern } from "./uuid";

const uuidSchema = z.string().regex(pgUuidPattern).transform(value => value.toLowerCase());
const recordSchema = z.object({
  id: uuidSchema, searchIdSnapshot: uuidSchema, mutationId: uuidSchema,
  requestedAt: z.iso.datetime(), purgeAfter: z.iso.datetime(),
  state: z.enum(["pending", "erasing", "cleanup_pending", "completed", "cancelled"]),
}).strict();
const ledgerSchema = z.object({ version: z.literal(1), exportedAt: z.iso.datetime(), records: z.array(recordSchema).max(10000) }).strict();
export type DeletionLedger = z.infer<typeof ledgerSchema>;
export class LedgerError extends Error { constructor() { super("Deletion ledger rejected; stop for owner review"); } }
export function parseDeletionLedger(input: unknown): DeletionLedger {
  try {
    const bytes = typeof input === "string" ? input : JSON.stringify(input);
    if (Buffer.byteLength(bytes) > 4 * 1024 * 1024) throw new LedgerError();
    const ledger = ledgerSchema.parse(JSON.parse(bytes));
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

type Tx = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];
type Authority = { origin: string; projectId: string };
type Record = DeletionLedger["records"][number];
async function replayRuntime(tx: Tx, authority: Authority) {
  await tx.execute(sql`set local search_path = public,pg_catalog`);
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '10s'`);
  const selected = await tx.execute(sql`select generation,replay_ledger_hash,replay_cursor,replay_generation from data_rights_runtime
    where id=1 and worker_origin=${authority.origin} and project_id=${authority.projectId}
      and (lease_expires_at is null or lease_expires_at<=clock_timestamp()) for update`);
  if (!selected.rows[0]) throw new LedgerError();
  return selected.rows[0] as { generation: number; replay_ledger_hash: string | null; replay_cursor: string | null; replay_generation: number | null };
}
async function cancelRestoredRequest(tx: Tx, id: string, searchId: string) {
  const cancelled = await tx.execute(sql`update data_deletion_requests set state='cancelled',cancelled_at=clock_timestamp(),
    requester_user_id=null,requester_user_id_snapshot=null,lease_token=null,lease_expires_at=null
    where id=${id}::uuid and search_id_snapshot=${searchId}::uuid and state in ('pending','cancelled')
      and (lease_expires_at is null or lease_expires_at<=clock_timestamp()) returning id`);
  if (!cancelled.rows.length) throw new LedgerError();
  await tx.execute(sql`update searches set deletion_request_id=null where id=${searchId}::uuid and deletion_request_id=${id}::uuid`);
}
async function importRecord(tx: Tx, record: Record, byId: Map<string, Record>) {
  await tx.execute(sql`select u.id from "user" u join searches s on s.owner_user_id=u.id
    where s.id=${record.searchIdSnapshot}::uuid for no key update of u`);
  const roots = await tx.execute(sql`select id,owner_user_id,deletion_request_id from searches where id=${record.searchIdSnapshot}::uuid for update`);
  const root = roots.rows[0];
  const existing = await tx.execute(sql`select id,search_id_snapshot,state,stage,
    purge_after = ${record.purgeAfter}::timestamptz as deadline_matches
    from data_deletion_requests where id=${record.id}::uuid for update`);
  const old = existing.rows[0];
  if (old && old.search_id_snapshot !== record.searchIdSnapshot) throw new LedgerError();
  if (record.state === "cancelled") {
    if (old) await cancelRestoredRequest(tx,record.id,record.searchIdSnapshot);
    return;
  }
  // A ledger cannot reverse a cancellation or replace an existing obligation's
  // exact deadline. Compare in PostgreSQL so microseconds never pass through Date.
  if (old && (old.state === "cancelled" || old.deadline_matches !== true)) throw new LedgerError();
  // Missing roots already satisfy database erasure. Keep any disposal manifests.
  if (!root) return;
  // UUID import order is independent of request time. Honour cancellations in
  // this exact ledger even if their UUID falls after a replacement request.
  const conflicting = await tx.execute(sql`select id from data_deletion_requests where search_id_snapshot=${record.searchIdSnapshot}::uuid
    and id<>${record.id}::uuid and state in ('pending','erasing','cleanup_pending') order by id limit 1 for update`);
  if (conflicting.rows.length) {
    const otherId = String(conflicting.rows[0].id);
    const cancellation = byId.get(otherId);
    if (cancellation?.state !== "cancelled" || cancellation.searchIdSnapshot !== record.searchIdSnapshot) throw new LedgerError();
    await cancelRestoredRequest(tx,otherId,record.searchIdSnapshot);
    if (root.deletion_request_id === otherId) root.deletion_request_id = null;
  }
  if (root.deletion_request_id && root.deletion_request_id !== record.id) {
    const other = await tx.execute(sql`select state from data_deletion_requests where id=${String(root.deletion_request_id)}::uuid for update`);
    if (other.rows[0]?.state !== "cancelled") throw new LedgerError();
  }
  // PostgreSQL microseconds are obligation boundaries. Never use Date here.
  if (!old) {
    await tx.execute(sql`insert into data_deletion_requests
      (id,search_id,search_id_snapshot,requester_user_id,requester_user_id_snapshot,mutation_id,requested_at,purge_after,copy_version,state)
      values (${record.id}::uuid,${record.searchIdSnapshot}::uuid,${record.searchIdSnapshot}::uuid,${String(root.owner_user_id)},${String(root.owner_user_id)},
      ${record.mutationId}::uuid,${record.requestedAt}::timestamptz,${record.purgeAfter}::timestamptz,'restore-ledger-v1','pending')`);
  } else {
    const resume = old.state === "erasing" && old.stage !== "database_erased";
    const updated = await tx.execute(sql`update data_deletion_requests set search_id=${record.searchIdSnapshot}::uuid,
      requester_user_id=coalesce(requester_user_id,${String(root.owner_user_id)}),
      requester_user_id_snapshot=coalesce(requester_user_id_snapshot,${String(root.owner_user_id)}),
      state=${resume ? "erasing" : "pending"},
      stage=${resume ? String(old.stage) : erasureStages[0].name},cursor=${resume ? sql`cursor` : sql`null`},
      database_erased_at=null,completed_at=null,cancelled_at=null,lease_token=null,lease_expires_at=null,last_error=null
      where id=${record.id}::uuid and (lease_expires_at is null or lease_expires_at<=clock_timestamp()) returning id`);
    if (!updated.rows.length) throw new LedgerError();
  }
  await tx.execute(sql`update searches set deletion_request_id=${record.id}::uuid where id=${record.searchIdSnapshot}::uuid`);
}

/** Owner restore only: traffic/workers remain off. Exact ledger bytes and the
 * captured configuration generation identify durable import progress. */
export async function replayDeletionLedger({ db, authority, ledger: input, maxPages, budgetMs = 240000 }: {
  db: AppDatabase; authority: Authority; ledger: unknown; maxPages?: number; budgetMs?: number;
}) {
  const ledger = parseDeletionLedger(input);
  const hash = createHash("sha256").update(typeof input === "string" ? input : JSON.stringify(input)).digest("hex");
  const started = performance.now();
  const budget = Number.isFinite(budgetMs) ? Math.min(240000,Math.max(1,budgetMs)) : 240000;
  const incomplete = () => ({ code: "incomplete",pages: 0,rows: 0,erased: 0 });
  const records = [...ledger.records].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byId = new Map(records.map(record => [record.id,record]));
  const initial = await db.transaction(async tx => {
    const selected = await replayRuntime(tx,authority);
    if (selected.replay_ledger_hash !== null && (selected.replay_ledger_hash !== hash || selected.replay_generation !== selected.generation)) throw new LedgerError();
    if (selected.replay_ledger_hash === null) await tx.execute(sql`update data_rights_runtime
      set replay_ledger_hash=${hash},replay_generation=${selected.generation},replay_cursor=null where id=1 and generation=${selected.generation}`);
    if (selected.replay_cursor && !byId.has(selected.replay_cursor)) throw new LedgerError();
    return { generation: selected.generation,cursor: selected.replay_cursor };
  });
  let cursor = initial.cursor;
  for (const record of records) {
    if (cursor && record.id<=cursor) continue;
    if (performance.now()-started>=budget-100) return incomplete();
    cursor = await db.transaction(async tx => {
      const selected = await replayRuntime(tx,authority);
      if (selected.generation !== initial.generation || selected.replay_generation !== initial.generation || selected.replay_ledger_hash !== hash) throw new LedgerError();
      if (selected.replay_cursor && selected.replay_cursor>=record.id) return selected.replay_cursor;
      await importRecord(tx,record,byId);
      // Import and checkpoint commit atomically; repeat invocations never start
      // again at record one or rewind already-running erasure stages.
      await tx.execute(sql`update data_rights_runtime set replay_cursor=${record.id}::uuid
        where id=1 and generation=${initial.generation} and replay_generation=${initial.generation} and replay_ledger_hash=${hash}`);
      return record.id;
    });
  }
  if (performance.now()-started>=budget-100) return incomplete();
  const outcome = await runSearchErasureWorker({ db,authority,maxPages,budgetMs: Math.max(1,budget-(performance.now()-started)) });
  if (outcome.code !== "ok") return outcome;
  for (let start=0;start<records.length;start+=100) {
    const due = records.slice(start,start+100).filter(record => record.state!=="cancelled");
    if (!due.length) continue;
    if (performance.now()-started>=budget-100) return { ...outcome,code: "incomplete" };
    const survivors = await db.execute(sql`select s.id from searches s join data_deletion_requests r on r.id=s.deletion_request_id
      where s.id in (${sql.join(due.map(record => sql`${record.searchIdSnapshot}::uuid`),sql`, `)}) and r.purge_after<=clock_timestamp() limit 1`);
    if (survivors.rows.length) return { ...outcome,code: "incomplete" };
  }
  await db.transaction(async tx => {
    const selected = await replayRuntime(tx,authority);
    if (selected.generation !== initial.generation || selected.replay_generation !== initial.generation || selected.replay_ledger_hash !== hash) throw new LedgerError();
    await tx.execute(sql`update data_rights_runtime set replay_ledger_hash=null,replay_cursor=null,replay_generation=null
      where id=1 and generation=${initial.generation} and replay_ledger_hash=${hash}`);
  });
  return outcome;
}
