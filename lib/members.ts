import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { planContext } from "./deals/context";
import { requireMember } from "./authz";
import { getDb } from "./db/client";
import { invitations, memberships, searches, steps, user } from "./db/schema";
import { logEvent } from "./log";

const searchName = z.string().min(1).max(80);

export { searchRoleLabel as roleLabel } from "./roles";

export function shownName(name: string | null | undefined, email: string) {
  const trimmed = name?.trim();
  return trimmed ? trimmed : email;
}

// Callers check membership first; requireMember rejects an id that is not a UUID.
export async function getSearchName(searchId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ name: searches.name })
    .from(searches)
    .where(eq(searches.id, searchId));
  return row?.name ?? null;
}

export async function listActiveMemberships(userId: string) {
  return getDb()
    .select({
      searchId: memberships.searchId,
      role: memberships.role,
      name: searches.name,
    })
    .from(memberships)
    .innerJoin(searches, eq(searches.id, memberships.searchId))
    .where(and(eq(memberships.userId, userId), isNull(memberships.removedAt)));
}

export async function listMembers(searchId: string) {
  return getDb()
    .select({
      userId: memberships.userId,
      role: memberships.role,
      email: user.email,
      name: user.name,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.searchId, searchId), isNull(memberships.removedAt)));
}

export async function listPendingInvites(searchId: string) {
  return getDb()
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.searchId, searchId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, new Date()),
      ),
    );
}

export async function renameSearch(actorUserId: string | null, searchId: string, name: string) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  const parsed = searchName.safeParse(name.trim());
  if (!parsed.success) return { ok: false as const, code: "validation" as const };
  await getDb().update(searches).set({ name: parsed.data }).where(eq(searches.id, searchId));
  return { ok: true as const, searchId };
}

export async function setDisplayName(actorUserId: string | null, name: string) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  const trimmed = name.trim();
  if (trimmed.length > 80) return { ok: false as const, code: "validation" as const };
  await getDb()
    .update(user)
    .set({ name: trimmed.length === 0 ? null : trimmed, updatedAt: new Date() })
    .where(eq(user.id, actorUserId));
  return { ok: true as const };
}

export async function removeMember(actorUserId: string | null, searchId: string, userId: string) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  if (!actorUserId || userId === actorUserId) return { ok: false as const, code: "forbidden" as const };

  const removed = await getDb().transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.searchId, searchId), eq(memberships.userId, userId)));
    if (!target || target.removedAt) return { ok: false as const, code: "not_found" as const };
    if (target.role === "buyer") return { ok: false as const, code: "forbidden" as const };
    const [person] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
    if (!person?.email) return { ok: false as const, code: "not_found" as const };
    await tx.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.id, target.id));
    // Membership lock precedes Plan. Repair even if the compatibility trigger contained a failure.
    const context = await planContext(tx, actorUserId, searchId);
    if (context.ok) await tx.update(steps).set({ assignedUserId: null, updatedAt: new Date() })
      .where(and(eq(steps.planId, context.plan.id), eq(steps.assignedUserId, userId), ne(steps.status, "done")));
    const revoked = await tx
      .update(invitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(invitations.searchId, searchId),
          eq(invitations.email, person.email.toLowerCase()),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
        ),
      )
      .returning({ id: invitations.id });
    return { ok: true as const, revoked: revoked.length };
  });

  if (!removed.ok) return removed;
  logEvent({ msg: "member removed", event: "member.removed", userId: actorUserId, searchId });
  if (removed.revoked > 0) {
    logEvent({ msg: "invite revoked", event: "invite.revoked", userId: actorUserId, searchId });
  }
  return { ok: true as const };
}
