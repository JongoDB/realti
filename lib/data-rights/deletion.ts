import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { memberships, searches, user } from "../db/schema";
import { getEnv } from "../env-runtime";
import { cancelQueuedSearchNotifications } from "../notifications/envelopes";
import type { DomainTx } from "../plans/commands";
import { pgUuidPattern as uuid } from "./uuid";

export type DeletionActor = { userId: string; sessionCreatedAt: Date };
const denied = <C extends string>(code: C) => ({ ok: false as const, code });
export const deletionCopyVersion = "search-deletion-v1";

type Request = {
  id: string; search_id_snapshot: string; requested_at: Date | string; purge_after: Date | string;
  state: string; requester_user_id: string | null; before_deadline: boolean;
};

export function canDeleteSearch(role: string, enabled = getEnv().TRUST_DELETION_ENABLED) {
  return role === "buyer" && enabled;
}

async function fresh(tx: DomainTx, actor: DeletionActor) {
  if (!(actor.sessionCreatedAt instanceof Date) || !Number.isFinite(actor.sessionCreatedAt.getTime())) return false;
  const result = await tx.execute(sql`select ${actor.sessionCreatedAt}::timestamptz <= clock_timestamp()
    and ${actor.sessionCreatedAt}::timestamptz > clock_timestamp() - interval '24 hours' as fresh`);
  return result.rows[0]?.fresh === true;
}

async function lockTarget(tx: DomainTx, actor: DeletionActor, searchId: string) {
  // Conflicts with admission SHARE, while allowing another member's FK to this
  // buyer (for example a Step assignment) to finish before the search fence.
  const [person] = await tx.select({ id: user.id }).from(user).where(eq(user.id, actor.userId)).for("no key update");
  if (!person) return denied("not_found");
  const [search] = await tx.select().from(searches).where(eq(searches.id, searchId)).for("update");
  if (!search) return denied("not_found");
  const [member] = await tx.select().from(memberships).where(and(
    eq(memberships.searchId, searchId), eq(memberships.userId, actor.userId), isNull(memberships.removedAt),
  )).for("update");
  if (!member) return denied("not_found");
  if (member.role !== "buyer" || search.ownerUserId !== actor.userId) return denied("forbidden");
  return { ok: true as const, search };
}

function scheduled(request: Request) {
  return { ok: true as const, requestId: request.id, requestedAt: new Date(request.requested_at), purgeAfter: new Date(request.purge_after) };
}

export async function scheduleSearchDeletion(actor: DeletionActor | null, searchId: string, confirmation: string, mutationId: string) {
  if (!getEnv().TRUST_DELETION_ENABLED) return denied("deletion_disabled");
  if (!actor) return denied("unauthenticated");
  if (!uuid.test(searchId)) return denied("not_found");
  if (!uuid.test(mutationId) || typeof confirmation !== "string" || confirmation.length > 1024) return denied("validation");
  return getDb().transaction(async tx => {
    const target = await lockTarget(tx, actor, searchId);
    if (!target.ok) return target;
    if (!await fresh(tx, actor)) return denied("reauth_required");
    if (confirmation.trim() !== target.search.name.trim()) return denied("confirmation_mismatch");
    const previous = await tx.execute(sql`select *, clock_timestamp() < purge_after as before_deadline
      from data_deletion_requests where mutation_id = ${mutationId}::uuid for update`);
    if (previous.rows.length) {
      const request = previous.rows[0] as Request;
      if (request.search_id_snapshot !== searchId.toLowerCase()) return denied("validation");
      if (request.state === "cancelled") return denied("undone");
      return scheduled(request);
    }
    if (target.search.deletionRequestId) {
      const active = await tx.execute(sql`select *, clock_timestamp() < purge_after as before_deadline
        from data_deletion_requests where id = ${target.search.deletionRequestId}::uuid and target_kind = 'search' for update`);
      return active.rows[0] ? scheduled(active.rows[0] as Request) : denied("not_found");
    }
    const id = crypto.randomUUID();
    const inserted = await tx.execute(sql`insert into data_deletion_requests
      (id, target_kind, search_id, search_id_snapshot, requester_user_id, requester_user_id_snapshot,
       mutation_id, requested_at, purge_after, copy_version, state)
      values (${id}::uuid, 'search', ${searchId}::uuid, ${searchId}::uuid, ${actor.userId}, ${actor.userId},
        ${mutationId}::uuid, now(), now() + interval '168 hours', ${deletionCopyVersion}, 'pending') returning *`);
    await cancelQueuedSearchNotifications(tx, searchId);
    await tx.update(searches).set({ deletionRequestId: id }).where(eq(searches.id, searchId));
    return scheduled(inserted.rows[0] as Request);
  });
}

export async function undoSearchDeletion(actor: DeletionActor | null, searchId: string) {
  if (!actor) return denied("unauthenticated");
  if (!uuid.test(searchId)) return denied("not_found");
  return getDb().transaction(async tx => {
    const target = await lockTarget(tx, actor, searchId);
    if (!target.ok) return target;
    if (!await fresh(tx, actor)) return denied("reauth_required");
    if (!target.search.deletionRequestId) return denied("not_found");
    // The worker claims under the same user/search/request lock order. The CAS
    // tests database time after any wait; a late worker never extends grace.
    const result = await tx.execute(sql`update data_deletion_requests set state = 'cancelled', cancelled_at = clock_timestamp(),
      requester_user_id = null, requester_user_id_snapshot = null
      where id = ${target.search.deletionRequestId}::uuid and target_kind = 'search' and state = 'pending'
        and requester_user_id = ${actor.userId} and clock_timestamp() < purge_after returning id`);
    if (!result.rows.length) return denied("deletion_too_late");
    await tx.update(searches).set({ deletionRequestId: null }).where(eq(searches.id, searchId));
    return { ok: true as const };
  });
}

export type SearchDeletionStatus = {
  requestId: string; requestedAt: Date; purgeAfter: Date; state: string;
  buyer: boolean; canUndo: boolean; name?: string; delayed: boolean;
};

// This recovery projection intentionally bypasses ordinary admission and exposes
// only status to current members. It cannot be used as a content capability.
export async function getSearchDeletionStatus(actorUserId: string | null, searchId: string): Promise<SearchDeletionStatus | null> {
  if (!actorUserId || !uuid.test(searchId)) return null;
  const result = await getDb().execute(sql`select r.id, r.requested_at, r.purge_after, r.state,
      s.name, coalesce(s.owner_user_id = ${actorUserId} and m.role = 'buyer',
        r.requester_user_id = ${actorUserId} and r.database_erased_at is not null) as buyer,
      (clock_timestamp() < r.purge_after and r.state = 'pending' and r.requester_user_id = ${actorUserId}) as can_undo,
      (r.last_error is not null or (clock_timestamp() > r.requested_at + interval '36 hours' and
        not exists (select 1 from data_rights_runtime where last_success_at > clock_timestamp() - interval '36 hours'))) as delayed
    from data_deletion_requests r
      left join searches s on s.deletion_request_id = r.id and s.id = r.search_id_snapshot
      left join memberships m on m.search_id = s.id and m.user_id = ${actorUserId} and m.removed_at is null
    where r.search_id_snapshot = ${searchId}::uuid and r.target_kind = 'search' and r.state in ('pending','erasing','cleanup_pending')
      and ((s.id is not null and m.id is not null) or (s.id is null and r.search_id is null
        and r.requester_user_id = ${actorUserId} and r.database_erased_at is not null and r.state = 'cleanup_pending'))`);
  const row = result.rows[0];
  if (!row) return null;
  return {
    requestId: String(row.id), requestedAt: new Date(row.requested_at as Date | string), purgeAfter: new Date(row.purge_after as Date | string),
    state: String(row.state), buyer: row.buyer === true, canUndo: row.buyer === true && row.can_undo === true,
    ...(row.buyer === true && row.name !== null ? { name: String(row.name) } : {}), delayed: row.delayed === true,
  };
}
