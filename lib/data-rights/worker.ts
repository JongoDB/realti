import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { isPgUuid } from "./uuid";
import { countQuarantinedRequests } from "./operations";
import { getDb, type AppDatabase } from "../db/client";
import { erasureStages, stageKey, type ErasureStage } from "./erasure";

type Tx = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];
type Authority = { origin: string; projectId: string };
type Claim = { id: string; search_id_snapshot: string; stage: string; cursor: string | null; token: string; generation: number };
export type WorkerResult = { code: "ok" | "disabled" | "configuration" | "busy" | "database" | "lease_lost" | "inventory"; pages: number; rows: number; erased: number; quarantined: number | null };
// A count becomes known only after the leased finalization commits.
const result = (code: WorkerResult["code"]): WorkerResult => ({ code, pages: 0, rows: 0, erased: 0, quarantined: null });
class WorkerError extends Error { constructor(readonly code: WorkerResult["code"]) { super(code); } }

async function setup(tx: Tx, remaining: number) {
  await tx.execute(sql`set local search_path = public, pg_catalog`);
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`select set_config('statement_timeout', ${String(Math.max(1, Math.floor(Math.min(10000, remaining))))}, true)`);
}
async function lockTarget(tx: Tx, searchId: string) {
  // Match scheduling/undo/admission: owner, search, then request. Legacy rows
  // are locked below before Plan/children. No external work in transactions.
  await tx.execute(sql`select u.id from "user" u join searches s on s.owner_user_id = u.id
    where s.id = ${searchId}::uuid for no key update of u`);
  const root = await tx.execute(sql`select id, deletion_request_id from searches where id = ${searchId}::uuid for update`);
  return root.rows[0];
}
async function runtime(tx: Tx, authority: Authority, token?: string, generation?: number) {
  const current = await tx.execute(sql`select generation from data_rights_runtime where id = 1
    and worker_origin = ${authority.origin} and project_id = ${authority.projectId}
    ${token ? sql`and lease_token = ${token}::uuid and lease_expires_at > clock_timestamp() and generation = ${generation}` : sql``}
    for update`);
  if (!current.rows[0]) throw new WorkerError(token ? "lease_lost" : "configuration");
  return Number(current.rows[0].generation);
}
async function claimRequest(tx: Tx, token: string, generation: number, requestId?: string): Promise<Claim | "inventory" | undefined> {
  const candidate = await tx.execute(sql`select id, search_id_snapshot from data_deletion_requests
    where target_kind = 'search' and state in ('pending','erasing') and purge_after <= clock_timestamp()
      and last_error is distinct from 'inventory'
      and (lease_expires_at is null or lease_expires_at <= clock_timestamp())
      ${requestId ? sql`and id = ${requestId}::uuid` : sql``}
    order by purge_after, id limit 1`);
  if (!candidate.rows[0]) return;
  const id = String(candidate.rows[0].id);
  const searchId = String(candidate.rows[0].search_id_snapshot);
  const root = await lockTarget(tx, searchId);
  // Candidate selection is only a hint: undo may have committed while owner
  // locks were waiting. Recheck under the request lock before reading its fence.
  const eligible = await tx.execute(sql`select id from data_deletion_requests where id = ${id}::uuid
    and target_kind = 'search' and state in ('pending','erasing') and purge_after <= clock_timestamp()
    and last_error is distinct from 'inventory'
    and (lease_expires_at is null or lease_expires_at <= clock_timestamp()) for update`);
  if (!eligible.rows.length) return;
  if (root && root.deletion_request_id !== id) {
    // This mismatch is discovered before a claim exists. Persist quarantine in
    // this transaction instead of throwing and rolling its evidence back.
    await tx.execute(sql`update data_deletion_requests set last_error = 'inventory',lease_token = null,lease_expires_at = null
      where id = ${id}::uuid`);
    return "inventory";
  }
  const claimed = await tx.execute(sql`update data_deletion_requests set state = 'erasing', lease_token = ${token}::uuid,
      lease_expires_at = clock_timestamp() + interval '330 seconds', generation = ${generation}, last_error = null
    where id = ${id}::uuid and state in ('pending','erasing') and purge_after <= clock_timestamp()
      and last_error is distinct from 'inventory'
      and (lease_expires_at is null or lease_expires_at <= clock_timestamp()) returning id, search_id_snapshot, stage, cursor`);
  if (!claimed.rows[0]) return;
  return { ...claimed.rows[0], token, generation } as Claim;
}
async function checkClaim(tx: Tx, claim: Claim) {
  const root = await lockTarget(tx, claim.search_id_snapshot);
  if (root && root.deletion_request_id !== claim.id) throw new WorkerError("inventory");
  const check = await tx.execute(sql`select id from data_deletion_requests where id = ${claim.id}::uuid
    and state = 'erasing' and lease_token = ${claim.token}::uuid and generation = ${claim.generation}
    and lease_expires_at > clock_timestamp() for update`);
  if (!check.rows.length) throw new WorkerError("lease_lost");
}
async function quarantineClaim(tx: Tx, claim: Claim) {
  await lockTarget(tx,claim.search_id_snapshot);
  const marked = await tx.execute(sql`update data_deletion_requests set last_error = 'inventory',lease_token = null,lease_expires_at = null
    where id = ${claim.id}::uuid and state = 'erasing' and lease_token = ${claim.token}::uuid
      and generation = ${claim.generation} and lease_expires_at > clock_timestamp() returning id`);
  if (!marked.rows.length) throw new WorkerError("lease_lost");
}

async function page(tx: Tx, claim: Claim, stage: ErasureStage): Promise<{ count: number; cursor: string | null }> {
  const table = sql.identifier(stage.table);
  const key = stageKey(stage);
  const selected = await tx.execute(sql`select ${key} as key from ${table} where ${stage.scope(claim.search_id_snapshot)}
    ${claim.cursor ? sql`and ${key} > ${claim.cursor} COLLATE "C"` : sql``} order by ${key} limit 100`);
  const keys = selected.rows.map(row => String(row.key));
  if (!keys.length) return { count: 0, cursor: null };
  const chosen = sql`${key} in (${sql.join(keys.map(key => sql`${key}`), sql`, `)})`;
  // Each page locks legacy rows first, then the single physical Plan, then its
  // children. The scoped root fence prevents newly admitted writers.
  const legacy = new Set(["photos", "photo_uploads", "offer_intents", "offer_intent_events", "votes", "household_notes", "comments", "homes", "criteria", "invitations", "memberships"]);
  const lock = () => tx.execute(sql`select ${key} from ${table} where ${chosen} order by ${key} for update`);
  if (legacy.has(stage.table)) await lock();
  await tx.execute(sql`select id from plans where search_id = ${claim.search_id_snapshot}::uuid order by id for update`);
  if (!legacy.has(stage.table)) await lock();
  if (stage.mode === "adopt") {
    await tx.execute(sql`update data_rights_cleanup_objects set request_id = ${claim.id}::uuid
      where ${chosen} and request_id is null and search_id_snapshot = ${claim.search_id_snapshot}::uuid`);
  } else if (stage.mode?.startsWith("manifest_")) {
    const kind = stage.mode === "manifest_photo" ? "photo" : stage.mode === "manifest_upload" ? "photo_upload" : "document";
    const locator = sql.identifier(kind === "document" ? "storage_ref" : "storage_key");
    // Preserve a conservative lower bound for outstanding photo puts. Disposal is
    // deferred to RLT-122 regardless; preserve that lower bound for late puts.
    const safe = kind === "photo_upload" ? sql`greatest(clock_timestamp(), created_at + interval '1 hour')` : sql`clock_timestamp()`;
    await tx.execute(sql`insert into data_rights_cleanup_objects (request_id, search_id_snapshot, provider_kind, object_id, locator, earliest_safe_delete)
      select ${claim.id}::uuid, ${claim.search_id_snapshot}::uuid, ${kind}, id, ${locator}, ${safe} from ${table} where ${chosen} and ${locator} is not null
      on conflict (search_id_snapshot, provider_kind, object_id) do update set request_id = excluded.request_id,
        locator = excluded.locator, earliest_safe_delete = greatest(data_rights_cleanup_objects.earliest_safe_delete,excluded.earliest_safe_delete),
        state = 'cleanup_pending', completed_at = null`);
    if (kind === "document") await tx.execute(sql`update documents set deleted_at = coalesce(deleted_at, clock_timestamp()) where ${chosen}`);
  } else if (stage.mode === "retire") {
    await tx.execute(sql`update participants set removed_at = coalesce(removed_at, clock_timestamp()), updated_at = clock_timestamp() where ${chosen}`);
  } else if (stage.mode === "unassign") {
    await tx.execute(sql`update steps set assigned_user_id = null, updated_at = clock_timestamp() where ${chosen}`);
  } else if (stage.mode === "clear_event_parents") {
    await tx.execute(sql`update plan_events set parent_event_id = null where ${chosen}`);
  } else if (stage.mode === "mail") {
    await tx.execute(sql`update mail_attempts set envelope_id = null, user_id = null, provider_id = null where ${chosen}`);
  } else {
    await tx.execute(sql`delete from ${table} where ${chosen}`);
  }
  return { count: keys.length, cursor: keys.at(-1)! };
}
async function save(tx: Tx, claim: Claim, stage: string, cursor: string | null, final = false) {
  const saved = await tx.execute(sql`update data_deletion_requests set stage = ${stage}, cursor = ${cursor},
    state = ${final ? "cleanup_pending" : "erasing"},
    database_erased_at = ${final ? sql`clock_timestamp()` : sql`database_erased_at`},
    lease_token = ${final ? sql`null` : sql`${claim.token}::uuid`},
    lease_expires_at = ${final ? sql`null` : sql`lease_expires_at`}
    where id = ${claim.id}::uuid and state = 'erasing' and lease_token = ${claim.token}::uuid
      and generation = ${claim.generation} and lease_expires_at > clock_timestamp() returning id`);
  if (!saved.rows.length) throw new WorkerError("lease_lost");
}

async function retentionPage(tx: Tx) {
  const objects = await tx.execute(sql`select id from data_rights_cleanup_objects
    where state='completed' and locator is null and completed_at < clock_timestamp()-interval '35 days'
    order by completed_at,id limit 100 for update`);
  if (objects.rows.length) {
    await tx.execute(sql`delete from data_rights_cleanup_objects where id in (${sql.join(objects.rows.map(row => sql`${String(row.id)}::uuid`),sql`, `)})`);
    return objects.rows.length;
  }
  const requests = await tx.execute(sql`select id from data_deletion_requests r
    where ((state='cancelled' and cancelled_at < clock_timestamp()-interval '35 days')
      or (state='completed' and completed_at < clock_timestamp()-interval '35 days'))
    and not exists(select 1 from data_rights_cleanup_objects o where o.request_id=r.id)
    and not exists(select 1 from searches s where s.deletion_request_id=r.id)
    order by coalesce(completed_at,cancelled_at),id limit 100 for update`);
  if (requests.rows.length) await tx.execute(sql`delete from data_deletion_requests where id in (${sql.join(requests.rows.map(row => sql`${String(row.id)}::uuid`),sql`, `)})`);
  return requests.rows.length;
}

/** Owner-authorized engine shared by production cron and offline restore replay.
 * No local-environment bypass or alternate erasure path. Singleton selection,
 * leases and generation checks apply equally to both callers. */
export async function runSearchErasureWorker({ db, authority, requestId, maxPages = 1000, budgetMs = 240000 }: {
  db: AppDatabase; authority: Authority; requestId?: string; maxPages?: number; budgetMs?: number;
}): Promise<WorkerResult> {
  const output = result("ok");
  if (!authority.origin || !authority.projectId || (requestId && !isPgUuid(requestId))) return result("configuration");
  const pageLimit = Number.isFinite(maxPages) ? Math.max(1, Math.min(1000, Math.floor(maxPages))) : 1000;
  const budget = Number.isFinite(budgetMs) ? Math.max(1, Math.min(240000, budgetMs)) : 240000;
  const deadline = performance.now() + budget;
  const token = randomUUID();
  let generation: number | undefined;
  let claim: Claim | undefined;
  let leased = false;
  let summaryVerified = false;
  try {
    generation = await db.transaction(async tx => {
      await setup(tx, deadline - performance.now());
      const generation = await runtime(tx, authority);
      const acquired = await tx.execute(sql`update data_rights_runtime set lease_token = ${token}::uuid,
        lease_expires_at = clock_timestamp() + interval '330 seconds' where id = 1 and generation = ${generation}
        and (lease_expires_at is null or lease_expires_at <= clock_timestamp()) returning id`);
      if (!acquired.rows.length) throw new WorkerError("busy");
      return generation;
    });
    leased = true;
    while (output.pages < pageLimit && performance.now() < deadline - 50) {
      if (!claim) {
        const candidate = await db.transaction(async tx => {
          await setup(tx, deadline - performance.now());
          await runtime(tx, authority, token, generation);
          return claimRequest(tx, token, generation!, requestId);
        });
        if (candidate === "inventory") {
          output.pages++;
          continue;
        }
        claim = candidate;
        if (!claim) {
          if (requestId) break;
          const pruned = await db.transaction(async tx => {
            await setup(tx,deadline-performance.now());
            await runtime(tx,authority,token,generation);
            const count = await retentionPage(tx);
            await runtime(tx,authority,token,generation);
            return count;
          });
          if (!pruned) break;
          output.pages++; output.rows += pruned;
          continue;
        }
      }
      const current = claim;
      const next = await db.transaction(async tx => {
        await setup(tx, deadline - performance.now());
        await runtime(tx, authority, token, generation);
        await checkClaim(tx, current);
        const index = erasureStages.findIndex(stage => stage.name === current.stage);
        if (index < 0 && current.stage !== "erase_root") throw new WorkerError("inventory");
        if (current.stage === "erase_root") {
          // Refuse unexpected surviving descendants instead of allowing an
          // unbounded cascade or losing an unregistered object's locator.
          for (const stage of erasureStages.filter(stage => !stage.mode)) {
            const leftover = await tx.execute(sql`select 1 from ${sql.identifier(stage.table)} where ${stage.scope(current.search_id_snapshot)} limit 1`);
            if (leftover.rows.length) throw new WorkerError("inventory");
          }
          await tx.execute(sql`delete from searches where id = ${current.search_id_snapshot}::uuid and deletion_request_id = ${current.id}::uuid`);
          await runtime(tx, authority, token, generation);
          await save(tx, current, "database_erased", null, true);
          return { count: 0, stage: "database_erased", cursor: null, final: true };
        }
        const processed = await page(tx, current, erasureStages[index]);
        const nextStage = processed.count ? current.stage : erasureStages[index + 1]?.name ?? "erase_root";
        await runtime(tx, authority, token, generation);
        await save(tx, current, nextStage, processed.cursor);
        return { ...processed, stage: nextStage, final: false };
      }).catch(async (error: unknown) => {
        if (!(error instanceof WorkerError) || error.code !== "inventory") throw error;
        // The failing page rolled back. Keep its fixed error under the same
        // generation/lease checks, then let other targets make progress.
        await db.transaction(async tx => {
          await setup(tx,deadline-performance.now());
          await runtime(tx,authority,token,generation);
          await quarantineClaim(tx,current);
          await runtime(tx,authority,token,generation);
        });
        return { quarantined: true as const };
      });
      output.pages++;
      if ("quarantined" in next) {
        claim = undefined;
        continue;
      }
      output.rows += next.count;
      if (next.final) { output.erased++; claim = undefined; if (requestId) break; }
      else claim = { ...current, stage: next.stage, cursor: next.cursor };
    }
  } catch (error) {
    output.code = error instanceof WorkerError ? error.code : "database";
  } finally {
    if (leased) {
      try {
        const quarantined = await db.transaction(async tx => {
          await setup(tx, 2000);
          await runtime(tx, authority, token, generation);
          if (claim) {
            const released = await tx.execute(sql`update data_deletion_requests set lease_token = null, lease_expires_at = null,
              last_error = ${output.code === "ok" ? null : output.code === "inventory" ? "inventory" : "database"}
              where id = ${claim.id}::uuid and state = 'erasing' and lease_token = ${token}::uuid and generation = ${generation}
                and lease_expires_at > clock_timestamp() returning id`);
            if (!released.rows.length) throw new WorkerError("lease_lost");
          }
          const count = await countQuarantinedRequests(tx);
          const finalized = await tx.execute(sql`update data_rights_runtime set lease_token = null, lease_expires_at = null,
            last_success_at = ${output.code === "ok" ? sql`clock_timestamp()` : sql`last_success_at`},
            cursor = ${claim?.id ?? null}::uuid where id = 1 and lease_token = ${token}::uuid and generation = ${generation}
            and lease_expires_at > clock_timestamp() returning id`);
          if (!finalized.rows.length) throw new WorkerError("lease_lost");
          return count;
        });
        output.quarantined = quarantined;
        summaryVerified = true;
      } catch (error) {
        if (error instanceof WorkerError) output.code = error.code;
        else if (output.code === "ok") output.code = "database";
      }
    }
  }
  if (summaryVerified && output.code === "ok" && output.quarantined !== null && output.quarantined>0) output.code = "inventory";
  return output;
}

export async function runDataRightsWorker({ db, env = process.env, origin, requestId, maxPages }: {
  db?: AppDatabase; env?: Readonly<Record<string, string | undefined>>; origin: string; requestId?: string; maxPages?: number;
}): Promise<WorkerResult> {
  if (env.TRUST_CLEANUP_ENABLED !== "true" || env.VERCEL_ENV !== "production") return result("disabled");
  if (!env.VERCEL_PROJECT_ID) return result("configuration");
  try {
    if (new URL(origin).origin !== origin || !origin.startsWith("https://")) return result("configuration");
    return await runSearchErasureWorker({ db: db ?? getDb(), authority: { origin, projectId: env.VERCEL_PROJECT_ID }, requestId, maxPages });
  } catch { return result("database"); }
}
