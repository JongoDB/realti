import { and, eq, isNull } from "drizzle-orm";
import { searches, user } from "../db/schema";
import type { AppDatabase } from "../db/client";
import type { DomainTx } from "../plans/commands";

// Admission and mutations hold these locks until their database work commits.
// SHARE conflicts with the scheduler's fence UPDATE; KEY SHARE would not.
// Always take the actor before the owning search, ahead of legacy and Plan locks.
export async function lockSearchFence(tx: DomainTx, actorId: string, searchId: string): Promise<boolean> {
  const [actor] = await tx.select({ id: user.id }).from(user).where(eq(user.id, actorId)).for("share");
  if (!actor) return false;
  const [search] = await tx.select({ fence: searches.deletionRequestId }).from(searches)
    .where(eq(searches.id, searchId)).for("share");
  return !!search && search.fence === null;
}

// A direct read still checks the database fence, even when deletion is disabled.
export async function searchAvailable(tx: DomainTx | AppDatabase, searchId: string): Promise<boolean> {
  const [search] = await tx.select({ id: searches.id }).from(searches)
    .where(and(eq(searches.id, searchId), isNull(searches.deletionRequestId)));
  return !!search;
}
