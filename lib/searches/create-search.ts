import { count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { memberships, searches } from "../db/schema";
import { ensurePlan, type DomainTx } from "../plans/commands";
import { logEvent } from "../log";
import { ownedSearchCap } from "./switcher-types";

const searchName = z.string().min(1).max(80);

export async function createSearch(actorUserId: string | null, name: string, tx?: DomainTx) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  const parsed = searchName.safeParse(name.trim());
  if (!parsed.success) return { ok: false as const, code: "validation" as const };

  // A caller's tx must use READ COMMITTED so the count sees commits made
  // while waiting for the advisory lock. The caller also owns post-commit logging.
  const create = async (connection: DomainTx) => {
    await connection.execute(sql`select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || ${actorUserId}, 0))`);
    // Count roots, including any scheduled deletion, so undo cannot exceed the cap.
    const [owned] = await connection.select({ n: count() }).from(searches).where(eq(searches.ownerUserId, actorUserId));
    if (owned.n >= ownedSearchCap) return { ok: false as const, code: "search_cap" as const };
    const [search] = await connection.insert(searches)
      .values({ ownerUserId: actorUserId, name: parsed.data }).returning({ id: searches.id });
    if (!search) throw new Error("search insert failed");
    await connection.insert(memberships).values({ searchId: search.id, userId: actorUserId, role: "buyer" });
    await ensurePlan(search.id, connection);
    return { ok: true as const, searchId: search.id };
  };
  if (tx) return create(tx);
  const result = await getDb().transaction(create);
  if (result.ok) logEvent({ msg: "search created", event: "search.created", userId: actorUserId, searchId: result.searchId });
  return result;
}
