// Also used by legacy commands and local fixture seeders outside Next's RSC loader.
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { deals, invitations, memberships, participants, plans, steps, user } from "../db/schema";
import { ensurePlan, type DomainTx } from "../plans/commands";
import { isHousehold, isLightRole, toWorkspaceRole } from "../roles";

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const denied = <C extends "unauthenticated" | "not_found" | "forbidden" | "validation" | "illegal_transition" | "deal_open_exists">(code: C) => ({ ok: false as const, code });
export type Participant = typeof participants.$inferSelect;
export type Step = typeof steps.$inferSelect;

export async function currentInviteEpoch(tx: DomainTx, searchId: string, userId: string) {
  const [row] = await tx.select({ id: invitations.id }).from(invitations)
    .innerJoin(user, and(eq(user.id, userId), sql`lower(trim(${user.email})) = ${invitations.email}`))
    .where(and(eq(invitations.searchId, searchId), sql`${invitations.acceptedAt} is not null`))
    .orderBy(desc(invitations.acceptedAt), desc(invitations.id)).limit(1);
  return row?.id ?? null;
}

export async function currentMember(tx: DomainTx, searchId: string, userId: string) {
  const [row] = await tx.select().from(memberships).where(and(eq(memberships.searchId, searchId), eq(memberships.userId, userId), isNull(memberships.removedAt)));
  return row ?? null;
}

export async function retireParticipant(tx: DomainTx, planId: string, participant: Participant, scope: "deal" | "search" = "deal") {
  await tx.update(participants).set({ removedAt: new Date(), updatedAt: new Date() }).where(eq(participants.id, participant.id));
  // Completed work and shares retain their historical Participant identity.
  await tx.update(steps).set({ assignedUserId: null, updatedAt: new Date() })
    .where(and(eq(steps.planId, planId), scope === "deal" ? eq(steps.dealId, participant.dealId) : undefined, eq(steps.assignedUserId, participant.userId), ne(steps.status, "done")));
}

export async function participantEffective(tx: DomainTx, searchId: string, participant: Participant) {
  if (participant.removedAt) return false;
  const member = await currentMember(tx, searchId, participant.userId);
  if (member && toWorkspaceRole(member.role) !== "agent") return false;
  if (participant.role === "agent" && (!member || member.id !== participant.legacyMembershipId || toWorkspaceRole(member.role) !== "agent")) return false;
  return participant.legacyInviteEpoch === await currentInviteEpoch(tx, searchId, participant.userId);
}

// All new operations serialize on one Plan. Never acquire legacy membership locks here.
// Deal/Participant locks are ordered before any Step/attachment mutation (including repair).
export async function planContext(tx: DomainTx, actor: string | null, searchId: string, dealId?: string | null) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(searchId) || (dealId != null && !uuidPattern.test(dealId))) return denied("not_found");
  let member = await currentMember(tx, searchId, actor);
  let role = member ? toWorkspaceRole(member.role) : null;
  // A deal-only participant proves search scope without granting Plan access.
  const candidates = await tx.select({ participant: participants }).from(participants)
    .innerJoin(deals, eq(deals.id, participants.dealId)).innerJoin(plans, eq(plans.id, deals.planId))
    .where(and(eq(plans.searchId, searchId), eq(participants.userId, actor), isNull(participants.removedAt), dealId ? eq(deals.id, dealId) : undefined));
  if ((!role || role === "family") && candidates.length === 0) return denied("not_found");
  const ensured = await ensurePlan(searchId, tx);
  if (!ensured) return denied("not_found");
  const [plan] = await tx.select().from(plans).where(eq(plans.id, ensured.id)).for("update");
  const dealRows = await tx.select().from(deals).where(eq(deals.planId, plan.id)).orderBy(asc(deals.id)).for("update");
  const rows = dealRows.length ? await tx.select().from(participants).where(inArray(participants.dealId, dealRows.map(d => d.id))).orderBy(asc(participants.id)).for("update") : [];
  const active: Participant[] = [];
  for (const p of rows) {
    if (p.removedAt) continue;
    if (await participantEffective(tx, searchId, p)) active.push(p);
    else await retireParticipant(tx, plan.id, p, "search");
  }
  // Re-read after waiting for the Plan lock: old membership writes may have committed.
  member = await currentMember(tx, searchId, actor);
  role = member ? toWorkspaceRole(member.role) : null;
  if (role === "family" || (member && !role)) return denied("not_found");
  const participant = active.find(p => p.userId === actor && p.dealId === dealId);
  if (dealId) {
    const deal = dealRows.find(d => d.id === dealId);
    if (!deal || (!isHousehold(role) && !participant)) return denied("not_found");
    return { ok: true as const, actor, searchId, plan, member, role: isHousehold(role) ? role! : participant!.role, participant, active, dealRows, deal };
  }
  if (!isHousehold(role) && role !== "agent") return denied("not_found");
  return { ok: true as const, actor, searchId, plan, member, role: role!, participant: undefined, active, dealRows, deal: undefined };
}
export type Context = Extract<Awaited<ReturnType<typeof planContext>>, { ok: true }>;

export async function withContext<T>(actor: string | null, searchId: string, dealId: string | null | undefined, work: (tx: DomainTx, context: Context) => Promise<T>) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(searchId) || (dealId != null && !uuidPattern.test(dealId))) return denied("not_found");
  return getDb().transaction(async tx => {
    const context = await planContext(tx, actor, searchId, dealId);
    return context.ok ? work(tx, context) : context;
  });
}

export async function effectiveAssignment(tx: DomainTx, ctx: Context, step: Step) {
  if (!step.assignedUserId) return null;
  const member = await currentMember(tx, ctx.searchId, step.assignedUserId);
  const role = member ? toWorkspaceRole(member.role) : null;
  if (step.ownerRole === "buyer" || step.ownerRole === "partner") return role === step.ownerRole ? step.assignedUserId : null;
  if (!step.dealId) return step.ownerRole === "agent" && role === "agent" ? step.assignedUserId : null;
  return ctx.active.some(p => p.dealId === step.dealId && p.userId === step.assignedUserId && p.role === step.ownerRole) ? step.assignedUserId : null;
}
export async function stepVisible(tx: DomainTx, ctx: Context, step: Step) {
  if (step.planId !== ctx.plan.id || step.dealId !== (ctx.deal?.id ?? null)) return false;
  return isHousehold(ctx.role) || ctx.role === "agent" || (ctx.role === "lender" && step.domain === "financing") || await effectiveAssignment(tx, ctx, step) === ctx.actor;
}

export async function dealSummaryVisible(tx: DomainTx, ctx: Context) {
  if (!isLightRole(ctx.role)) return true;
  const rows = await tx.select().from(steps).where(eq(steps.dealId, ctx.deal!.id));
  for (const step of rows) if (await stepVisible(tx, ctx, step)) return true;
  return false;
}
