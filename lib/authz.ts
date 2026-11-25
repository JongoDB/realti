import { stepReadOnlyReason } from "./plans/lifecycle";
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "./db/client";
import { memberships, plans } from "./db/schema";
import { logEvent } from "./log";
import { documents as documentTable, participants as participantTable, steps as stepTable, user as userTable } from "./db/schema";
import { dealSummaryVisible, denied, stepVisible, withReadContext, withRenderContext, readTransaction } from "./deals/context";
import { documentAccess, documentVisible, projectDocument, projectStep, stepAccess, type StepAction, type DocumentAction } from "./deals/access";
import { isHousehold, isLightRole, storedSearchRoles, toWorkspaceRole } from "./roles";

const roles = storedSearchRoles;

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

export type SearchMembershipState = typeof memberships.$inferSelect & { deletionRequestId: string | null };

async function readMembership(actorUserId: string, searchId: string): Promise<SearchMembershipState | undefined> {
  // Keep the membership projection first: the request query counter recognizes
  // this raw row. A scalar snapshot preserves one query without widening joins.
  const [row] = await getDb().select({ ...getTableColumns(memberships),
    deletionRequestId: sql<string | null>`(select deletion_request_id from searches where id = ${memberships.searchId})`,
  }).from(memberships).where(and(
    eq(memberships.searchId, searchId), eq(memberships.userId, actorUserId), isNull(memberships.removedAt),
  ));
  return row;
}

const renderMembership = cache(readMembership);

// Recovery/layout may inspect this request-local snapshot even when fenced.
// It is not content admission; requireRenderMember evaluates fence and role.
export function readRenderMemberState(actorUserId: string | null, searchId: string): Promise<SearchMembershipState | undefined> {
  if (!actorUserId || !uuidPattern.test(searchId)) return Promise.resolve(undefined);
  return renderMembership(actorUserId, searchId);
}

// Writes and route handlers can use this fresh lookup directly. Read commands
// may use requireRenderMember: React cache is a no-op outside a render, and
// mutation commands recheck authority before writing rather than reusing a read.
export function requireMember(actorUserId: string | null, searchId: string, allowed?: readonly Role[]) {
  return checkMember(readMembership, actorUserId, searchId, allowed);
}

// Cache only the row, keyed by primitives. Each caller still evaluates its own role policy.
export function requireRenderMember(actorUserId: string | null, searchId: string, allowed?: readonly Role[]) {
  return checkMember(renderMembership, actorUserId, searchId, allowed);
}

async function checkMember(
  lookup: typeof readMembership,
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
  const row = await lookup(actorUserId, searchId);
  if (!row || row.deletionRequestId !== null || !isRole(row.role)) {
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

// New Deal authorization is separate from the persisted search Role contract above.
export { toWorkspaceRole } from "./roles";
export type { StoredSearchRole, WorkspaceRole } from "./roles";


export type ReadOptions = { mode?: "render" };
async function legacyRenderAccess(actor: string | null, searchId: string) {
  const access = await requireRenderMember(actor, searchId);
  if (!access.ok) return access;
  if (access.role === "family") return denied("not_found");
  const [plan] = await getDb().select({ id: plans.id }).from(plans).where(eq(plans.searchId, searchId));
  return plan ? null : { ok: true as const, userId: access.userId, searchId, role: toWorkspaceRole(access.role)!, plan: null };
}
export async function requirePlanAccess(actor: string | null, searchId: string, options: ReadOptions = {}) {
  if (options.mode === "render") {
    const legacy = await legacyRenderAccess(actor, searchId);
    if (legacy) return legacy;
  }
  return (options.mode === "render" ? withRenderContext : withReadContext)(actor, searchId, null, async (_tx, ctx) => ({
    ok: true as const, userId: ctx.actor, searchId, role: ctx.role,
    plan: isHousehold(ctx.role) ? ctx.plan : { id: ctx.plan.id, searchId, createdAt: ctx.plan.createdAt },
  }));
}
export async function requireDealAccess(actor: string | null, searchId: string, dealId: string, options: ReadOptions = {}) {
  return (options.mode === "render" ? withRenderContext : withReadContext)(actor, searchId, dealId, async (tx, ctx) => {
    if (!await dealSummaryVisible(tx, ctx)) return denied("not_found");
    const deal = ctx.deal!;
    return { ok: true as const, role: ctx.role, deal: { id: deal.id, status: deal.status, homeAddress: deal.homeSnapshot } };
  });
}
export async function requireStepAccess(actor: string | null, searchId: string, stepId: string, action: StepAction, options: ReadOptions = {}) {
  if (!actor) return denied("unauthenticated");
  return readTransaction(async (tx, stale) => {
    const r = await stepAccess(tx, actor, searchId, stepId, action, stale);
    if (!r.ok) return r;
    return { ok: true as const, role: r.ctx.role, step: await projectStep(tx, r.ctx, r.step) };
  }, options.mode ?? "repair");
}
export async function requireDocumentAccess(actor: string | null, searchId: string, documentId: string, action: DocumentAction, options: ReadOptions = {}) {
  if (!actor) return denied("unauthenticated");
  return readTransaction(async (tx, stale) => {
    const r = await documentAccess(tx, actor, searchId, documentId, action, stale);
    return r.ok ? { ok: true as const, role: r.ctx.role, document: projectDocument(r.ctx, r.document) } : r;
  }, options.mode ?? "repair");
}
export async function listDealParticipants(actor: string | null, searchId: string, dealId: string, options: ReadOptions = {}) {
  return (options.mode === "render" ? withRenderContext : withReadContext)(actor, searchId, dealId, async (tx, ctx) => {
    if (isLightRole(ctx.role)) return denied("not_found");
    const rows = await tx.select({ id: participantTable.id, userId: participantTable.userId, role: participantTable.role, name: userTable.name, email: userTable.email })
      .from(participantTable).innerJoin(userTable, eq(userTable.id, participantTable.userId)).where(eq(participantTable.dealId, dealId));
    const active = new Set(ctx.active.map(p => p.id));
    return { ok: true as const, participants: rows.filter(r => active.has(r.id)).map(r => isHousehold(ctx.role) ? r : { name: r.name?.trim() || "Participant", role: r.role }) };
  });
}
export async function listAccessibleSteps(actor: string | null, searchId: string, dealId: string | null = null, options: { actionable?: boolean } & ReadOptions = {}) {
  if (options.mode === "render" && !dealId) {
    const legacy = await legacyRenderAccess(actor, searchId);
    if (legacy) return legacy.ok ? { ok: true as const, steps: [] } : legacy;
  }
  return (options.mode === "render" ? withRenderContext : withReadContext)(actor, searchId, dealId, async (tx, ctx) => {
    const rows = await tx.select().from(stepTable).where(and(eq(stepTable.planId, ctx.plan.id), dealId ? eq(stepTable.dealId, dealId) : isNull(stepTable.dealId)));
    const result = [];
    for (const step of rows) {
      if (options.actionable && (ctx.deal?.status === "terminated" || step.status === "done" || await stepReadOnlyReason(tx, ctx, step))) continue;
      if (await stepVisible(tx, ctx, step)) result.push(await projectStep(tx, ctx, step));
    }
    if (isLightRole(ctx.role) && !await dealSummaryVisible(tx, ctx)) return denied("not_found");
    return { ok: true as const, steps: result };
  });
}
export async function listAccessibleDocuments(actor: string | null, searchId: string, dealId: string | null = null, options: ReadOptions = {}) {
  if (options.mode === "render" && !dealId) {
    const legacy = await legacyRenderAccess(actor, searchId);
    if (legacy) return legacy.ok ? { ok: true as const, documents: [] } : legacy;
  }
  return (options.mode === "render" ? withRenderContext : withReadContext)(actor, searchId, dealId, async (tx, ctx) => {
    const rows = await tx.select().from(documentTable).where(and(eq(documentTable.planId, ctx.plan.id), dealId ? eq(documentTable.dealId, dealId) : isNull(documentTable.dealId), isNull(documentTable.deletedAt)));
    const result = [];
    for (const doc of rows) if (await documentVisible(tx, ctx, doc)) result.push(projectDocument(ctx, doc));
    if (isLightRole(ctx.role) && result.length === 0 && !await dealSummaryVisible(tx, ctx)) return denied("not_found");
    return { ok: true as const, documents: result };
  });
}
