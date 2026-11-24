import { lockSearchFence } from "../data-rights/guards";
import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { deals, homes, memberships, offerIntents, participants, user } from "../db/schema";
import { validDate, type DomainTx } from "../plans/commands";
import { professionalRoles, toWorkspaceRole } from "../roles";
import { currentInviteEpoch, currentMember, dealSummaryVisible, denied, planContext, retireParticipant, uuidPattern, withContext, withReadContext, type Context } from "./context";

const contractSchema = z.strictObject({ homeId: z.uuid(), effectiveOn: z.string().refine(validDate), originOfferIntentId: z.uuid().nullable().optional() });

// Acquire legacy KEY SHARE before Plan. Never reverse this order inside a new-table command.
async function lockAgentMemberships(tx: DomainTx, searchId: string, userId?: string) {
  if (!uuidPattern.test(searchId)) return;
  await tx.select({ id: memberships.id }).from(memberships)
    .where(and(eq(memberships.searchId, searchId), userId ? eq(memberships.userId, userId) : undefined, isNull(memberships.removedAt)))
    .orderBy(asc(memberships.id)).for("key share");
}
async function insertAgent(tx: DomainTx, ctx: Context, dealId: string, userId: string) {
  const member = await currentMember(tx, ctx.searchId, userId);
  if (!member || toWorkspaceRole(member.role) !== "agent") return denied("validation");
  const existing = ctx.active.find(p => p.dealId === dealId && p.userId === userId);
  if (existing) return denied("validation");
  const [p] = await tx.insert(participants).values({ dealId, userId, role: "agent", invitedByUserId: ctx.actor, legacyMembershipId: member.id, legacyInviteEpoch: await currentInviteEpoch(tx, ctx.searchId, userId) }).returning();
  return { ok: true as const, participantId: p.id };
}
export async function createDeal(actor: string | null, searchId: string, input: unknown) {
  if (!actor) return denied("unauthenticated");
  return getDb().transaction(async tx => {
    if (!uuidPattern.test(searchId)) return denied("not_found");
    if (!await lockSearchFence(tx, actor, searchId)) return denied("not_found");
    const requester = await currentMember(tx, searchId, actor);
    const role = requester && toWorkspaceRole(requester.role);
    if (!role || role === "family") return denied("not_found");
    if (role !== "buyer") return denied("forbidden");
    const parsed = contractSchema.safeParse(input);
    if (!parsed.success) return denied("validation");
    const { homeId, effectiveOn, originOfferIntentId } = parsed.data;
    // Legacy deletes own these rows before their FK actions touch Deals. Take these
    // KEY SHARE locks before Plan/Deal locks so the old writer never joins a cycle.
    const [home] = await tx.select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, searchId))).for("key share");
    if (!home) return denied("not_found");
    if (originOfferIntentId) {
      const [offer] = await tx.select().from(offerIntents).where(and(eq(offerIntents.id, originOfferIntentId), eq(offerIntents.searchId, searchId), eq(offerIntents.homeId, homeId))).for("key share");
      if (!offer) return denied("not_found");
    }
    await lockAgentMemberships(tx, searchId);
    const ctx = await planContext(tx, actor, searchId);
    if (!ctx.ok) return ctx;
    if (ctx.role !== "buyer") return denied("forbidden");
    if (ctx.dealRows.some(d => d.status === "under_contract")) return denied("deal_open_exists");
    const [deal] = await tx.insert(deals).values({ planId: ctx.plan.id, homeId, homeSnapshot: { addressLine: home.addressLine, city: home.city, state: home.state, zip: home.zip }, originOfferIntentId, effectiveOn, status: "under_contract", createdByUserId: actor }).returning();
    const agents = await tx.select().from(memberships).where(and(eq(memberships.searchId, searchId), isNull(memberships.removedAt))).orderBy(asc(memberships.id));
    for (const member of agents) if (toWorkspaceRole(member.role) === "agent") await insertAgent(tx, ctx, deal.id, member.userId);
    return { ok: true as const, dealId: deal.id };
  });
}
async function finishDeal(actor: string | null, searchId: string, dealId: string, date: unknown, status: "closed" | "terminated") {
  return withContext(actor, searchId, dealId, async (tx, ctx) => {
    if (!await dealSummaryVisible(tx, ctx)) return denied("not_found");
    if (ctx.role !== "buyer") return denied("forbidden");
    if (!validDate(date) || date < ctx.deal!.effectiveOn) return denied("validation");
    if (ctx.deal!.status !== "under_contract") return denied("illegal_transition");
    const [changed] = await tx.update(deals).set({ status, closedOn: status === "closed" ? date : null, terminatedOn: status === "terminated" ? date : null, updatedAt: new Date() }).where(and(eq(deals.id, dealId), eq(deals.status, "under_contract"))).returning();
    return changed ? { ok: true as const, dealId } : denied("illegal_transition");
  });
}
export const closeDeal = (actor: string | null, searchId: string, dealId: string, date: unknown) => finishDeal(actor, searchId, dealId, date, "closed");
export const terminateDeal = (actor: string | null, searchId: string, dealId: string, date: unknown) => finishDeal(actor, searchId, dealId, date, "terminated");

export async function enrollAgent(actor: string | null, searchId: string, dealId: string, userId: string) {
  if (!actor) return denied("unauthenticated");
  // Authorize the scoped Deal without locks before touching the target membership.
  const authorized = await withReadContext(actor, searchId, dealId, async (tx, ctx) => {
    if (!await dealSummaryVisible(tx, ctx)) return denied("not_found");
    return ctx.role === "buyer" ? { ok: true as const } : denied("forbidden");
  });
  if (!authorized.ok) return authorized;
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, actor, searchId)) return denied("not_found");
    await lockAgentMemberships(tx, searchId, userId);
    const ctx = await planContext(tx, actor, searchId, dealId);
    if (!ctx.ok) return ctx;
    if (ctx.role !== "buyer") return denied("forbidden");
    return insertAgent(tx, ctx, dealId, userId);
  });
}
const inviteSchema = z.strictObject({ dealId: z.uuid(), role: z.enum(professionalRoles).exclude(["agent"]), invitedByUserId: z.string().min(1) });
/** Internal ROOM seam. The caller must be verified invite acceptance, never an action/route
 * accepting arbitrary account ids. acceptingUserId comes from that accepting session;
 * invite comes from the buyer-authorized verified invitation, not a client form. */
export async function enrollFromVerifiedInvite(acceptingUserId: string | null, searchId: string, invite: unknown) {
  if (!acceptingUserId) return denied("unauthenticated");
  const parsed = inviteSchema.safeParse(invite);
  if (!parsed.success) return denied("validation");
  const { dealId, role, invitedByUserId } = parsed.data;
  return withContext(invitedByUserId, searchId, dealId, async (tx, ctx) => {
    if (ctx.role !== "buyer") return denied("forbidden");
    const member = await currentMember(tx, searchId, acceptingUserId);
    if (member) return denied("validation");
    if (ctx.active.some(p => p.dealId === dealId && p.userId === acceptingUserId)) return denied("validation");
    // Resolve only the known accepting-session id. Never query accounts by invitee email.
    const [account] = await tx.select({ id: user.id }).from(user).where(eq(user.id, acceptingUserId));
    if (!account) return denied("validation");
    const [p] = await tx.insert(participants).values({ dealId, userId: acceptingUserId, role, invitedByUserId, createdAt: sql`statement_timestamp()`, updatedAt: sql`statement_timestamp()`, legacyInviteEpoch: await currentInviteEpoch(tx, searchId, acceptingUserId) }).returning();
    return { ok: true as const, participantId: p.id };
  });
}
export async function removeParticipant(actor: string | null, searchId: string, participantId: string) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(participantId)) return denied("not_found");
  return getDb().transaction(async tx => {
    const [found] = await tx.select().from(participants).where(eq(participants.id, participantId));
    if (!found) return denied("not_found");
    const ctx = await planContext(tx, actor, searchId, found.dealId);
    if (!ctx.ok) return ctx;
    const target = ctx.active.find(p => p.id === participantId);
    if (!target) return denied("not_found");
    if (ctx.role !== "buyer") return denied("forbidden");
    await retireParticipant(tx, ctx.plan.id, target);
    return { ok: true as const };
  });
}
