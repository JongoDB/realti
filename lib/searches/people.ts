import { searchAvailable } from "../data-rights/guards";
import { eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "../db/client";
import { memberships, user } from "../db/schema";

// Include former members: vote tallies, saver attribution and former-member labels need them.
const cachedSearchPeople = cache(async (searchId: string) => getDb()
  .select({ userId: memberships.userId, role: memberships.role, removedAt: memberships.removedAt, name: user.name, email: user.email })
  .from(memberships).innerJoin(user, eq(user.id, memberships.userId))
  .where(eq(memberships.searchId, searchId)));

export async function readRenderSearchPeople(searchId: string) {
  return await searchAvailable(getDb(), searchId) ? cachedSearchPeople(searchId) : [];
}

// Historic savers/uploaders can lack a membership row altogether. Preserve their names too.
export async function readRenderPeople(searchId: string, ids: string[]) {
  const members = await readRenderSearchPeople(searchId);
  const people = new Map(members.map(row => [row.userId, { id: row.userId, name: row.name, email: row.email }]));
  const missing = !await searchAvailable(getDb(), searchId) ? [] : [...new Set(ids)].filter(id => !people.has(id));
  if (missing.length) {
    const rows = await getDb().select({ id: user.id, name: user.name, email: user.email }).from(user).where(inArray(user.id, missing));
    for (const row of rows) people.set(row.id, row);
  }
  return { people, members: new Map(members.map(row => [row.userId, row])) };
}
