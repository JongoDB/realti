import { lockSearchFence } from "./data-rights/guards";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { retireMemberParticipants } from "./deals/context";
import { requireMember } from "./authz";
import { getDb } from "./db/client";
import { invitations, memberships, plans, searches, steps, user } from "./db/schema";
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
    .where(and(eq(searches.id, searchId), isNull(searches.deletionRequestId)));
  return row?.name ?? null;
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
    .where(and(eq(memberships.searchId, searchId), isNull(memberships.removedAt), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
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
        sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`,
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
  return getDb().transaction(async tx => {
    // Root edits serialize on the actor before taking SHARE admission, avoiding
    // two root writers both upgrading their search SHARE lock to UPDATE.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, access.userId)).for("no key update");
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.update(searches).set({ name: parsed.data }).where(eq(searches.id, searchId));
    return { ok: true as const, searchId };
  });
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

  return endMembership(actorUserId, searchId, userId, "member.removed");
}

export async function leaveSearch(actorUserId: string | null, searchId: string) {
  const access = await requireMember(actorUserId, searchId, ["partner", "family", "realtor"]);
  if (!access.ok) return access;
  return endMembership(access.userId, searchId, access.userId, "member.left");
}

// Both owner removal and self-leave use the same atomic cleanup. No household mail.
async function endMembership(actorUserId: string, searchId: string, userId: string, event: "member.removed" | "member.left") {
  const removed = await getDb().transaction(async (tx) => {
    if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
    const [target] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.searchId, searchId), eq(memberships.userId, userId))).for("update");
    if (!target || target.removedAt) return { ok: false as const, code: "not_found" as const };
    if (target.role === "buyer") return { ok: false as const, code: "forbidden" as const };
    const [person] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
    if (!person?.email) return { ok: false as const, code: "not_found" as const };
    await tx.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.id, target.id));
    // Membership lock precedes Plan. Repair even if the compatibility trigger contained a failure.
    // Access has already ended on self-leave: load by search, never through actor access.
    const [plan] = await tx.select({ id: plans.id }).from(plans).where(eq(plans.searchId, searchId)).for("update");
    if (plan) {
      await retireMemberParticipants(tx, plan.id, userId);
      await tx.update(steps).set({ assignedUserId: null, updatedAt: new Date() })
        .where(and(eq(steps.planId, plan.id), eq(steps.assignedUserId, userId), ne(steps.status, "done")));
    }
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
  logEvent({ msg: event === "member.left" ? "member left" : "member removed", event, userId: actorUserId, searchId });
  if (removed.revoked > 0) {
    logEvent({ msg: "invite revoked", event: "invite.revoked", userId: actorUserId, searchId });
  }
  return { ok: true as const };
}
