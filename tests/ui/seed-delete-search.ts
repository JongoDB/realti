import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { session, searches, memberships } from "../../lib/db/schema";
import { resetTables } from "./session";
import { createSearch } from "../../lib/searches/create-search";
import { saveHome } from "../../lib/homes/commands";
import { addUser, cookieFor } from "./seed-rest";

export async function seedDeleteSearch() {
  await resetTables();
  const users = {
    buyer: await addUser("Bea", "buyer@example.com"),
    partner: await addUser("Pat", "partner@example.com"),
    family: await addUser("Gran", "family@example.com"),
    realtor: await addUser("Rae", "realtor@example.com"),
  };
  const created = await createSearch(users.buyer, "Lake Norman search");
  if (!created.ok) throw new Error(created.code);
  await getDb().insert(memberships).values((["partner", "family", "realtor"] as const).map(role => ({ searchId: created.searchId, userId: users[role], role })));
  const home = await saveHome(users.buyer, created.searchId, { url: "https://example.com/delete-search-home", facts: { addressLine: "118 Dogwood Hollow Rd" } });
  if (!home.ok) throw new Error(home.code);
  const other = await createSearch(users.buyer, "Other search");
  if (!other.ok) throw new Error(other.code);
  const outsider = await addUser("Nia", "delete-outsider@example.com");
  return { searchId: created.searchId, users, cookies: {
    buyer: await cookieFor(users.buyer), partner: await cookieFor(users.partner),
    family: await cookieFor(users.family), realtor: await cookieFor(users.realtor),
  }, outsider: await cookieFor(outsider) };
}
export async function staleDeletionSession(userId: string) {
  await getDb().update(session).set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(session.userId, userId));
}

export async function fenceDeleteSearch(searchId: string, buyerId: string, options: { expired?: boolean; state?: "pending" | "erasing" | "cleanup_pending"; delayed?: boolean } = {}) {
  const id = randomUUID();
  await getDb().execute(sql`insert into data_deletion_requests
    (id,target_kind,search_id,search_id_snapshot,requester_user_id,requester_user_id_snapshot,mutation_id,requested_at,purge_after,copy_version,state,last_error)
    values (${id}::uuid,'search',${searchId}::uuid,${searchId}::uuid,${buyerId},${buyerId},${randomUUID()}::uuid,
    now() - interval '1 hour', ${options.expired ? new Date(Date.now()-1000) : new Date(Date.now()+6*86400000)}, 'search-deletion-v1',${options.state ?? "pending"},${options.delayed ? "database" : null})`);
  await getDb().update(searches).set({ deletionRequestId: id }).where(eq(searches.id, searchId));
  return id;
}

// The root stays available after Undo, but its cancelled mutation remains a receipt.
export async function seedCancelledDeletion(searchId: string) {
  const mutationId = randomUUID();
  await getDb().execute(sql`insert into data_deletion_requests
    (id,target_kind,search_id,search_id_snapshot,mutation_id,requested_at,purge_after,copy_version,state,cancelled_at)
    values (${randomUUID()}::uuid,'search',${searchId}::uuid,${searchId}::uuid,${mutationId}::uuid,
      now() - interval '1 hour', now() + interval '167 hours', 'search-deletion-v1','cancelled',now())`);
  return mutationId;
}

export async function deletionMutations(searchId: string) {
  const result = await getDb().execute(sql`select mutation_id, state from data_deletion_requests
    where search_id_snapshot = ${searchId}::uuid order by requested_at, id`);
  return result.rows.map(row => ({ mutationId: String(row.mutation_id), state: String(row.state) }));
}
