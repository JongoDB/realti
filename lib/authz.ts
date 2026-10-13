import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "./db/client";
import { memberships } from "./db/schema";
import { logEvent } from "./log";

const roles = ["buyer", "partner", "family", "realtor"] as const;

export type Role = (typeof roles)[number];

export function isRole(role: string): role is Role {
  return (roles as readonly string[]).includes(role);
}

export type MemberContext = {
  userId: string;
  searchId: string;
  role: Role;
  membershipId: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireMember(
  actorUserId: string | null,
  searchId: string,
  allowed?: readonly Role[],
): Promise<({ ok: true } & MemberContext) | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" }> {
  if (!actorUserId) return { ok: false, code: "unauthenticated" };
  if (!uuidPattern.test(searchId)) {
    logEvent({
      msg: "membership denied",
      event: "authz.denied",
      code: "not_found",
      userId: actorUserId,
    });
    return { ok: false, code: "not_found" };
  }
  const [row] = await getDb()
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.searchId, searchId),
        eq(memberships.userId, actorUserId),
        isNull(memberships.removedAt),
      ),
    );
  if (!row || !isRole(row.role)) {
    logEvent({
      msg: "membership denied",
      event: "authz.denied",
      code: "not_found",
      userId: actorUserId,
      searchId,
    });
    return { ok: false, code: "not_found" };
  }
  if (allowed && !allowed.includes(row.role)) {
    logEvent({
      msg: "membership denied",
      event: "authz.denied",
      code: "forbidden",
      userId: actorUserId,
      searchId,
    });
    return { ok: false, code: "forbidden" };
  }
  return {
    ok: true,
    userId: row.userId,
    searchId: row.searchId,
    role: row.role,
    membershipId: row.id,
  };
}
