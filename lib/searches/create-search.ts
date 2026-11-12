import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { memberships, searches } from "../db/schema";
import { ensurePlan } from "../plans/commands";
import { logEvent } from "../log";

const searchName = z.string().min(1).max(80);

function isOwnerConflict(error: unknown) {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: string }).code;
    if (code === "owner_already_has_search" || code === "23505") return true;
  }
  if (typeof error === "object" && error !== null && "cause" in error) {
    return isOwnerConflict((error as { cause?: unknown }).cause);
  }
  return false;
}

export async function createSearch(actorUserId: string | null, name: string) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  const parsed = searchName.safeParse(name.trim());
  if (!parsed.success) return { ok: false as const, code: "validation" as const };
  try {
    const searchId = await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: searches.id })
        .from(searches)
        .where(eq(searches.ownerUserId, actorUserId));
      if (existing) {
        const error = new Error("owner_already_has_search");
        (error as Error & { code: string }).code = "owner_already_has_search";
        throw error;
      }
      const [search] = await tx
        .insert(searches)
        .values({ ownerUserId: actorUserId, name: parsed.data })
        .returning({ id: searches.id });
      if (!search) throw new Error("search insert failed");
      await tx.insert(memberships).values({
        searchId: search.id,
        userId: actorUserId,
        role: "buyer",
      });
      await ensurePlan(search.id, tx);
      return search.id;
    });
    logEvent({
      msg: "search created",
      event: "search.created",
      userId: actorUserId,
      searchId,
    });
    return { ok: true as const, searchId };
  } catch (error) {
    if (isOwnerConflict(error)) return { ok: false as const, code: "owner_already_has_search" as const };
    throw error;
  }
}

export async function findOwnedSearch(userId: string) {
  const [row] = await getDb()
    .select({ id: searches.id })
    .from(searches)
    .where(eq(searches.ownerUserId, userId));
  return row ?? null;
}
