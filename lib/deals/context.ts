import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { captureBarrier } from "../notifications/capture";
// Shared by domain commands and local fixture seeders outside Next's RSC loader.
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { deals, invitations, memberships, participants, plans, searches, steps, user } from "../db/schema";
import { logEvent } from "../log";
import { ensurePlan, type DomainTx } from "../plans/commands";
import { isHousehold, isLightRole, toWorkspaceRole } from "../roles";

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const denied = <C extends "unauthenticated" | "not_found" | "forbidden" | "validation" | "illegal_transition" | "deal_open_exists" | "step_read_only" | "generated_step_requires_removal">(code: C) => ({ ok: false as const, code });
export type Participant = typeof participants.$inferSelect;
export type Step = typeof steps.$inferSelect;
export type StaleSearches = Set<string> & { render?: boolean };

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
async function loadMembers(tx: DomainTx, searchId: string) {
  return tx.select({ member: memberships, name: user.name }).from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId)).where(eq(memberships.searchId, searchId));
}

// One batch evaluates current membership and invitation epoch for every Participant.
// Timestamp comparisons stay in PostgreSQL so sub-millisecond changes cannot disappear
// when JavaScript decodes timestamptz values as Date objects.
async function loadParticipants(tx: DomainTx, searchId: string, planId: string) {
  return tx.select({
    participant: participants, member: memberships, name: user.name,
    epoch: sql<string | null>`(select i.id from public.invitations i
      where i.search_id = ${searchId} and i.email = lower(trim(${user.email}))
        and i.accepted_at is not null order by i.accepted_at desc, i.id desc limit 1)`,
    membershipChangedAfter: sql<boolean>`coalesce(${memberships.createdAt} > ${participants.createdAt}, false)
      or coalesce(${memberships.removedAt} > ${participants.createdAt}, false)`,
  }).from(participants).innerJoin(deals, eq(deals.id, participants.dealId))
    .innerJoin(user, eq(user.id, participants.userId))
    .leftJoin(memberships, and(eq(memberships.searchId, searchId), eq(memberships.userId, participants.userId)))
    .where(eq(deals.planId, planId)).orderBy(asc(participants.id));
}
function effectiveParticipant(row: Awaited<ReturnType<typeof loadParticipants>>[number]) {
  const { participant: p, member, epoch, membershipChangedAfter } = row;
  if (p.removedAt || p.legacyInviteEpoch !== epoch) return false;
  if (p.role === "agent") return !!member && !member.removedAt
    && member.id === p.legacyMembershipId && toWorkspaceRole(member.role) === "agent";
  // Non-agent participation and active search membership are mutually exclusive.
  // A historical removal before a fresh buyer-authorized enrollment is harmless.
  return !member || (!!member.removedAt && !membershipChangedAfter);
}
export async function retireParticipant(tx: DomainTx, planId: string, participant: Participant, scope: "deal" | "search" = "deal") {
  await tx.update(participants).set({ removedAt: new Date(), updatedAt: new Date() }).where(and(eq(participants.id, participant.id), isNull(participants.removedAt)));
  await tx.update(steps).set({ assignedUserId: null, updatedAt: new Date() })
    .where(and(eq(steps.planId, planId), scope === "deal" ? eq(steps.dealId, participant.dealId) : undefined, eq(steps.assignedUserId, participant.userId), ne(steps.status, "done")));
}
// Caller holds the owning Plan lock, after ending the legacy membership.
// Share Participant retirement with normal Deal removal and stale-access repair.
export async function retireMemberParticipants(tx: DomainTx, planId: string, userId: string) {
  const rows = await tx.select({ participant: participants }).from(participants)
    .innerJoin(deals, eq(deals.id, participants.dealId))
    .where(and(eq(deals.planId, planId), eq(participants.userId, userId), isNull(participants.removedAt)))
    .orderBy(asc(participants.id)).for("update", { of: participants });
  for (const { participant } of rows) await retireParticipant(tx, planId, participant, "search");
}

async function retireStale(tx: DomainTx, planId: string, rows: Awaited<ReturnType<typeof loadParticipants>>) {
  const stale = rows.filter(r => !r.participant.removedAt && !effectiveParticipant(r));
  if (!stale.length) return;
  await tx.select({ id: participants.id }).from(participants)
    .where(inArray(participants.id, stale.map(r => r.participant.id))).orderBy(asc(participants.id)).for("update");
  for (const row of stale) await retireParticipant(tx, planId, row.participant, "search");
}

/** Internal, idempotent repair command. Authorization decisions never depend on it. */
export async function reconcileSearchParticipants(searchId: string) {
  await getDb().transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '250ms'`);
    await tx.execute(sql`set local statement_timeout = '1s'`);
    // Background repair has no actor; hold the search admission lock before Plan.
    const [search] = await tx.select({ fence: searches.deletionRequestId }).from(searches).where(eq(searches.id, searchId)).for("share");
    if (!search || search.fence !== null) return;
    const [plan] = await tx.select().from(plans).where(eq(plans.searchId, searchId)).for("update");
    if (plan) await retireStale(tx, plan.id, await loadParticipants(tx, searchId, plan.id));
  });
}
export async function readTransaction<T>(work: (tx: DomainTx, stale: StaleSearches) => Promise<T>, mode: "repair" | "render" = "repair") {
  const stale: StaleSearches = new Set<string>();
  stale.render = mode === "render";
  const result = await getDb().transaction(tx => work(tx, stale));
  // Separate short writes only for detected stale access. Failed repairs cannot turn
  // a denial into a grant, abort a read, or revive an old Participant identity.
  for (const searchId of mode === "render" ? [] : stale) {
    try { await reconcileSearchParticipants(searchId); }
    catch { logEvent({ msg: "deal revocation repair deferred", event: "authz.repair_deferred", searchId }); }
  }
  return result;
}

// Supplying stale makes this a plain read. Commands omit it and lock Plan first,
// followed only by their target Deal and affected Participants, never legacy rows.
export async function planContext(tx: DomainTx, actor: string | null, searchId: string, dealId?: string | null, stale?: StaleSearches, render = stale?.render === true) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(searchId) || (dealId != null && !uuidPattern.test(dealId))) return denied("not_found");
  if (!(stale ? await searchAvailable(tx, searchId) : await lockSearchFence(tx, actor, searchId))) return denied("not_found");
  let memberRows = await loadMembers(tx, searchId);
  let member = memberRows.find(r => r.member.userId === actor && !r.member.removedAt)?.member ?? null;
  let role = member ? toWorkspaceRole(member.role) : null;
  if (!role || role === "family") {
    const candidates = await tx.select({ id: participants.id }).from(participants)
      .innerJoin(deals, eq(deals.id, participants.dealId)).innerJoin(plans, eq(plans.id, deals.planId))
      .where(and(eq(plans.searchId, searchId), eq(participants.userId, actor), isNull(participants.removedAt), dealId ? eq(deals.id, dealId) : undefined)).limit(1);
    if (!candidates.length) return denied("not_found");
  }
  let ensured = (await tx.select().from(plans).where(eq(plans.searchId, searchId)))[0] ?? null;
  if (!ensured && !render) {
    if (stale && !await lockSearchFence(tx, actor, searchId)) return denied("not_found");
    ensured = await ensurePlan(searchId, tx);
  }
  if (!ensured) return denied("not_found");
  let plan = ensured;
  if (!stale) {
    [plan] = await tx.select().from(plans).where(eq(plans.id, ensured.id)).for("update");
    if (dealId) await tx.select({ id: deals.id }).from(deals).where(and(eq(deals.id, dealId), eq(deals.planId, plan.id))).for("update");
    memberRows = await loadMembers(tx, searchId);
    member = memberRows.find(r => r.member.userId === actor && !r.member.removedAt)?.member ?? null;
    role = member ? toWorkspaceRole(member.role) : null;
  }
  const dealRows = await tx.select().from(deals).where(eq(deals.planId, plan.id));
  const rows = await loadParticipants(tx, searchId, plan.id);
  if (stale) {
    if (rows.some(r => !r.participant.removedAt && !effectiveParticipant(r))) stale.add(searchId);
  } else {
    const affected = rows.filter(r => !r.participant.removedAt && (r.participant.dealId === dealId || !effectiveParticipant(r)));
    if (affected.length) await tx.select({ id: participants.id }).from(participants)
      .where(inArray(participants.id, affected.map(r => r.participant.id))).orderBy(asc(participants.id)).for("update");
    await retireStale(tx, plan.id, rows);
  }
  const active = rows.filter(effectiveParticipant).map(r => r.participant);
  if (role === "family" || (member && !role)) return denied("not_found");
  const people = new Map<string, { name: string; role: string | null }>(memberRows.map(r => [r.member.userId, { name: r.name?.trim() || "Participant", role: toWorkspaceRole(r.member.role) }]));
  for (const r of rows) if (!people.has(r.participant.userId) || (r.participant.dealId === dealId && effectiveParticipant(r))) people.set(r.participant.userId, { name: r.name?.trim() || "Participant", role: r.participant.role });
  const participant = active.find(p => p.userId === actor && p.dealId === dealId);
  const base = { actor, searchId, plan, member, active, dealRows, people, memberRows };
  if (dealId) {
    const deal = dealRows.find(d => d.id === dealId);
    if (!deal || (!isHousehold(role) && !participant)) return denied("not_found");
    return { ok: true as const, ...base, role: isHousehold(role) ? role! : participant!.role, participant, deal };
  }
  if (!isHousehold(role) && role !== "agent") return denied("not_found");
  return { ok: true as const, ...base, role: role!, participant: undefined, deal: undefined };
}
export type Context = Extract<Awaited<ReturnType<typeof planContext>>, { ok: true }>;
export async function withContext<T>(actor: string | null, searchId: string, dealId: string | null | undefined, work: (tx: DomainTx, context: Context) => Promise<T>, read: boolean | "render" = false) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(searchId) || (dealId != null && !uuidPattern.test(dealId))) return denied("not_found");
  const run = async (tx: DomainTx, stale?: StaleSearches) => {
    const context = await planContext(tx, actor, searchId, dealId, stale, read === "render");
    return context.ok ? work(tx, context) : context;
  };
  return read ? readTransaction(run, read === "render" ? "render" : "repair") : getDb().transaction(async tx => {
    await captureBarrier(tx);
    return run(tx);
  });
}
type ContextDenial = Exclude<Awaited<ReturnType<typeof planContext>>, { ok: true }>;
class HouseholdContextDenied extends Error {
  constructor(readonly result: ContextDenial | { ok: false; code: "forbidden" }) { super("Household access changed"); }
}
// Household-only commands authorize BEFORE ensure/repair, then reauthorize in
// the ordinary Plan-first context. A changed authorization rolls back all work.
export async function withHouseholdContext<T>(actor: string | null, searchId: string, work: (tx: DomainTx, context: Context) => Promise<T>) {
  if (!actor) return denied("unauthenticated");
  if (!uuidPattern.test(searchId)) return denied("not_found");
  try {
    return await getDb().transaction(async tx => {
      await captureBarrier(tx);
      if (!await lockSearchFence(tx, actor, searchId)) return denied("not_found");
      const member = await currentMember(tx, searchId, actor);
      const role = member ? toWorkspaceRole(member.role) : null;
      if (!role || role === "family") return denied("not_found");
      if (!isHousehold(role)) return denied("forbidden");
      const context = await planContext(tx, actor, searchId, null);
      if (!context.ok) throw new HouseholdContextDenied(context);
      if (!isHousehold(context.role)) throw new HouseholdContextDenied(denied("forbidden"));
      return work(tx, context);
    });
  } catch (error) {
    if (error instanceof HouseholdContextDenied) return error.result;
    throw error;
  }
}

export const withReadContext: typeof withContext = (actor, searchId, dealId, work) => withContext(actor, searchId, dealId, work, true);

// Render/prefetch must never provision Plans or persist revocation repairs.
export const withRenderContext: typeof withContext = (actor, searchId, dealId, work) => withContext(actor, searchId, dealId, work, "render");

export async function effectiveAssignment(_tx: DomainTx, ctx: Context, step: Step) {
  if (!step.assignedUserId) return null;
  const member = ctx.memberRows.find(r => r.member.userId === step.assignedUserId && !r.member.removedAt)?.member;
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
