import { canDeleteSearch } from "../data-rights/deletion";
import { and, asc, count, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { memberships, searches } from "../db/schema";

import type { SearchSwitcherData } from "./switcher-types";
export { redirectsHome } from "./switcher-types";
export type { SearchSwitcherData, SearchSwitcherRow } from "./switcher-types";

// Shared by /, the layout, and the homes list. Count roots separately: removed or
// scheduled memberships cannot give an owner another slot before erasure.
export async function listSearchSwitcher(userId: string): Promise<SearchSwitcherData> {
  const [rows, [owned]] = await Promise.all([
    getDb().select({ searchId: searches.id, name: sql<string>`case when ${searches.deletionRequestId} is not null and ${searches.ownerUserId} <> ${userId} then '' else ${searches.name} end`, deletionRequestId: searches.deletionRequestId, role: memberships.role,
      owned: sql<boolean>`${memberships.role} = 'buyer'` })
      .from(memberships).innerJoin(searches, eq(searches.id, memberships.searchId))
      .where(and(eq(memberships.userId, userId), isNull(memberships.removedAt)))
      .orderBy(desc(sql`${memberships.role} = 'buyer'`),
        desc(sql`case when ${memberships.role} = 'buyer' then ${searches.createdAt} else ${memberships.createdAt} end`), asc(searches.id)),
    getDb().select({ n: count() }).from(searches).where(eq(searches.ownerUserId, userId)),
  ]);
  return { rows, ownedCount: owned.n, deletionEnabled: canDeleteSearch("buyer") };
}

