import { withMailReservation } from "./email/meter";
import { lockSearchFence, searchAvailable } from "./data-rights/guards";
import { getEnv } from "./env-runtime";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireMember } from "./authz";
import { getDb } from "./db/client";
import { invitations, memberships, searches, user } from "./db/schema";
import { getMailTransport } from "./email/mailer";
import { logEvent } from "./log";
import { roleLabel } from "./members";
import { personName } from "./names";

const inviteTtlMs = 14 * 24 * 60 * 60 * 1000;
const inviteWindowMs = 24 * 60 * 60 * 1000;
const inviteRateCap = 20;
const roleCaps = { partner: 6, family: 12, realtor: 2 } as const;
const tokenPattern = /^[0-9a-f]{64}$/;
type InviteRole = keyof typeof roleCaps;

function isInviteRole(role: string): role is InviteRole {
  return role === "partner" || role === "family" || role === "realtor";
}

export function normalizeInviteToken(token: string) {
  const normalized = token.trim().toLowerCase();
  if (!tokenPattern.test(normalized)) return null;
  return normalized;
}

function hashToken(rawToken: string) {
  return createHash("sha256").update(rawToken).digest("hex");
}

function appOrigin() {
  return (getEnv().BETTER_AUTH_URL).replace(/\/$/, "");
}

function oneLine(value: string) {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function parseInvite(email: string, role: string): { email: string; role: InviteRole } | null {
  const normalized = email.trim().toLowerCase();
  if (!z.email().safeParse(normalized).success) return null;
  if (!isInviteRole(role)) return null;
  return { email: normalized, role };
}

export async function inviteMember(actorUserId: string | null, searchId: string, email: string, role: string) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  const parsed = parseInvite(email, role);
  if (!parsed || !actorUserId) return { ok: false as const, code: "validation" as const };

  const outcome = await getDb().transaction(async (tx) => {
    if (!await lockSearchFence(tx, actorUserId, searchId)) return { kind: "not_found" as const };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('invite-by'), hashtext(${actorUserId}))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('invite'), hashtext(${searchId}))`);
    const [active] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(user, eq(user.id, memberships.userId))
      .where(
        and(
          eq(memberships.searchId, searchId),
          sql`lower(${user.email}) = ${parsed.email}`,
          isNull(memberships.removedAt),
        ),
      );
    if (active) return { kind: "already_member" as const };

    const since = new Date(Date.now() - inviteWindowMs);
    const [rate] = await tx
      .select({ n: count() })
      .from(invitations)
      .where(and(eq(invitations.searchId, searchId), gt(invitations.createdAt, since)));
    if (Number(rate?.n ?? 0) >= inviteRateCap) return { kind: "invite_rate" as const };
    const [inviterRate] = await tx.select({ n: count() }).from(invitations)
      .where(and(eq(invitations.invitedByUserId, actorUserId), gt(invitations.createdAt, since)));
    if (Number(inviterRate?.n ?? 0) >= inviteRateCap) return { kind: "invite_rate" as const };

    const [memberCount] = await tx
      .select({ n: count() })
      .from(memberships)
      .where(
        and(eq(memberships.searchId, searchId), eq(memberships.role, parsed.role), isNull(memberships.removedAt)),
      );
    const [pendingCount] = await tx
      .select({ n: count() })
      .from(invitations)
      .where(
        and(
          eq(invitations.searchId, searchId),
          eq(invitations.role, parsed.role),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, new Date()),
          sql`${invitations.email} <> ${parsed.email}`,
        ),
      );
    if (Number(memberCount?.n ?? 0) + Number(pendingCount?.n ?? 0) >= roleCaps[parsed.role]) {
      return { kind: "role_cap" as const };
    }

    const previous = await tx
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(
          eq(invitations.searchId, searchId),
          eq(invitations.email, parsed.email),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
        ),
      );
    if (previous.length > 0) {
      await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          inArray(
            invitations.id,
            previous.map((row) => row.id),
          ),
        );
    }

    const [search] = await tx.select({ name: searches.name }).from(searches).where(eq(searches.id, searchId));
    if (!search) return { kind: "not_found" as const };
    const rawToken = randomBytes(32).toString("hex");
    const [created] = await tx
      .insert(invitations)
      .values({
        searchId,
        email: parsed.email,
        role: parsed.role,
        tokenHash: hashToken(rawToken),
        invitedByUserId: actorUserId,
        expiresAt: new Date(Date.now() + inviteTtlMs),
      })
      .returning({ id: invitations.id });
    if (!created) throw new Error("invite insert failed");
    return {
      kind: "created" as const,
      invitationId: created.id,
      rawToken,
      searchName: search.name,
      role: parsed.role,
      email: parsed.email,
      revoked: previous.length,
    };
  });

  if (outcome.kind === "already_member") return { ok: true as const, code: "already_member" as const, searchId };
  if (outcome.kind === "invite_rate") return { ok: false as const, code: "invite_rate" as const };
  if (outcome.kind === "role_cap") return { ok: false as const, code: "role_cap" as const };
  if (outcome.kind === "not_found") return { ok: false as const, code: "not_found" as const };

  if (outcome.revoked > 0) {
    logEvent({ msg: "invite revoked", event: "invite.revoked", userId: actorUserId, searchId });
  }
  logEvent({ msg: "invite created", event: "invite.created", userId: actorUserId, searchId });

  const acceptUrl = `${appOrigin()}/invite/${outcome.rawToken}`;
  let emailDelivered = true;
  try {
    if (!await searchAvailable(getDb(), searchId)) return { ok: false as const, code: "not_found" as const };
    const delivered = await withMailReservation(outcome.email, "invitation", getMailTransport(), async send => {
      if (!await getDb().transaction(tx => lockSearchFence(tx, actorUserId, searchId))) return false;
      await send({
        kind: "invitation",
        to: outcome.email,
        subject: `You're invited to ${oneLine(outcome.searchName)}`,
        text: [
          `You're invited to ${oneLine(outcome.searchName)} as a ${roleLabel(outcome.role)}.`,
          "",
          `Accept: ${acceptUrl}`,
          "",
          "This invitation expires in 14 days.",
          "",
        ].join("\n"),
      });
      return true;
    });
    emailDelivered = delivered;
  } catch (error) {
    emailDelivered = false;
    await logEvent({
      error,
      level: "error",
      msg: "invite email failed",
      event: "email.failed",
      userId: actorUserId,
      searchId,
    });
  }
  return { ok: true as const, invitationId: outcome.invitationId, emailDelivered };
}

export async function revokeInvite(actorUserId: string | null, searchId: string, invitationId: string) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invitationId)) {
    return { ok: false as const, code: "not_found" as const };
  }
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const [row] = await tx
      .select({ id: invitations.id, acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt })
      .from(invitations)
      .where(and(eq(invitations.id, invitationId), eq(invitations.searchId, searchId)));
    if (!row || row.acceptedAt || row.revokedAt) return { ok: false as const, code: "not_found" as const };
    await tx
      .update(invitations)
      .set({ revokedAt: new Date() })
      .where(and(eq(invitations.id, invitationId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    logEvent({ msg: "invite revoked", event: "invite.revoked", userId: actorUserId, searchId });
    return { ok: true as const };
  });
}

export type InviteView =
  | { state: "invite_revoked" }
  | { state: "invite_expired" }
  | {
      state: "open";
      email: string;
      role: InviteRole;
      searchName: string;
      searchId: string;
      expiresAt: Date;
      // Who sent it, as the search shows them (docs/specs/ui-overhaul.md § Invite).
      invitedBy: string;
    };

async function membershipForEmail(searchId: string, email: string) {
  const [row] = await getDb()
    .select({ id: memberships.id, removedAt: memberships.removedAt })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.searchId, searchId), sql`lower(${user.email}) = ${email}`));
  return row ?? null;
}

export async function loadInvite(rawToken: string): Promise<InviteView> {
  const token = normalizeInviteToken(rawToken);
  if (!token) return { state: "invite_revoked" };
  const [row] = await getDb()
    .select({
      email: invitations.email,
      role: invitations.role,
      searchId: invitations.searchId,
      searchName: searches.name,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
      revokedAt: invitations.revokedAt,
      inviterName: user.name,
      inviterEmail: user.email,
    })
    .from(invitations)
    .innerJoin(searches, eq(searches.id, invitations.searchId))
    .innerJoin(user, eq(user.id, invitations.invitedByUserId))
    .where(eq(invitations.tokenHash, hashToken(token)));
  if (!row || row.revokedAt || !isInviteRole(row.role) || !await searchAvailable(getDb(), row.searchId)) {
    return { state: "invite_revoked" };
  }
  if (row.acceptedAt) {
    const membership = await membershipForEmail(row.searchId, row.email);
    if (!membership || membership.removedAt) return { state: "invite_revoked" };
  } else if (row.expiresAt.getTime() <= Date.now()) {
    return { state: "invite_expired" };
  }
  return {
    state: "open",
    email: row.email,
    role: row.role,
    searchName: row.searchName,
    searchId: row.searchId,
    expiresAt: row.expiresAt,
    invitedBy: personName({ name: row.inviterName, email: row.inviterEmail }),
  };
}

export async function acceptInvite(actorUserId: string | null, rawToken: string) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  const token = normalizeInviteToken(rawToken);
  if (!token) return { ok: false as const, code: "invite_revoked" as const };
  const [actor] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, actorUserId));
  if (!actor?.email) return { ok: false as const, code: "unauthenticated" as const };
  const actorEmail = actor.email.toLowerCase();
  const tokenHash = hashToken(token);

  const result = await getDb().transaction(async (tx) => {
    const [initial] = await tx.select({ searchId: invitations.searchId }).from(invitations).where(eq(invitations.tokenHash, tokenHash));
    if (!initial || !await lockSearchFence(tx, actorUserId, initial.searchId)) return { ok: false as const, code: "invite_revoked" as const };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('accept-invite'), hashtext(${tokenHash}))`);
    const [row] = await tx.select().from(invitations).where(eq(invitations.tokenHash, tokenHash));
    if (!row || row.revokedAt || !isInviteRole(row.role)) {
      return { ok: false as const, code: "invite_revoked" as const };
    }
    const [membership] = await tx
      .select({ id: memberships.id, removedAt: memberships.removedAt, userId: memberships.userId })
      .from(memberships)
      .innerJoin(user, eq(user.id, memberships.userId))
      .where(and(eq(memberships.searchId, row.searchId), sql`lower(${user.email}) = ${row.email}`))
      // Leave/remove lock membership before Plan and pending invitations. Take the
      // same order before accepting; a waiting old invite must not restore access.
      .for("update", { of: memberships });

    if (row.acceptedAt) {
      if (!membership || membership.removedAt) return { ok: false as const, code: "invite_revoked" as const };
      if (actorEmail !== row.email) return { ok: false as const, code: "invite_email_mismatch" as const };
      return { ok: true as const, code: "already_member" as const, searchId: row.searchId };
    }
    if (row.expiresAt.getTime() <= Date.now()) return { ok: false as const, code: "invite_expired" as const };
    if (actorEmail !== row.email) return { ok: false as const, code: "invite_email_mismatch" as const };

    // Revoke and replace do not take the token lock, so this CAS is the pending check.
    const updated = await tx
      .update(invitations)
      .set({ acceptedAt: new Date() })
      .where(
        and(
          eq(invitations.id, row.id),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, new Date()),
        ),
      )
      .returning({ id: invitations.id });
    if (updated.length === 0) return { ok: false as const, code: "invite_revoked" as const };
    const [own] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.searchId, row.searchId), eq(memberships.userId, actorUserId)));
    if (!own) {
      await tx.insert(memberships).values({ searchId: row.searchId, userId: actorUserId, role: row.role });
    } else if (own.removedAt) {
      await tx.update(memberships).set({ removedAt: null, role: row.role }).where(eq(memberships.id, own.id));
    }
    return { ok: true as const, searchId: row.searchId };
  });

  if (result.ok && !("code" in result)) {
    logEvent({
      msg: "invite accepted",
      event: "invite.accepted",
      userId: actorUserId,
      searchId: result.searchId,
    });
  }
  return result;
}
