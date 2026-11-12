import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "./db/client";
import { memberships } from "./db/schema";
import { logEvent } from "./log";
import { documents as documentTable, participants as participantTable, steps as stepTable, user as userTable } from "./db/schema";
import { dealSummaryVisible, denied, stepVisible, withReadContext, readTransaction } from "./deals/context";
import { documentAccess, documentVisible, projectDocument, projectStep, stepAccess, type StepAction, type DocumentAction } from "./deals/access";
import { isHousehold, isLightRole, storedSearchRoles } from "./roles";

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

// New Deal authorization is separate from the persisted search Role contract above.
export { toWorkspaceRole } from "./roles";
export type { StoredSearchRole, WorkspaceRole } from "./roles";


export async function requirePlanAccess(actor: string | null, searchId: string) {
  return withReadContext(actor, searchId, null, async (_tx, ctx) => ({
    ok: true as const, userId: ctx.actor, searchId, role: ctx.role,
    plan: isHousehold(ctx.role) ? ctx.plan : { id: ctx.plan.id, searchId, createdAt: ctx.plan.createdAt },
  }));
}
export async function requireDealAccess(actor: string | null, searchId: string, dealId: string) {
  return withReadContext(actor, searchId, dealId, async (tx, ctx) => {
    if (!await dealSummaryVisible(tx, ctx)) return denied("not_found");
    const deal = ctx.deal!;
    return { ok: true as const, role: ctx.role, deal: { id: deal.id, status: deal.status, homeAddress: deal.homeSnapshot } };
  });
}
export async function requireStepAccess(actor: string | null, searchId: string, stepId: string, action: StepAction) {
  if (!actor) return denied("unauthenticated");
  return readTransaction(async (tx, stale) => {
    const r = await stepAccess(tx, actor, searchId, stepId, action, stale);
    if (!r.ok) return r;
    return { ok: true as const, role: r.ctx.role, step: await projectStep(tx, r.ctx, r.step) };
  });
}
export async function requireDocumentAccess(actor: string | null, searchId: string, documentId: string, action: DocumentAction) {
  if (!actor) return denied("unauthenticated");
  return readTransaction(async (tx, stale) => {
    const r = await documentAccess(tx, actor, searchId, documentId, action, stale);
    return r.ok ? { ok: true as const, role: r.ctx.role, document: projectDocument(r.ctx, r.document) } : r;
  });
}
export async function listDealParticipants(actor: string | null, searchId: string, dealId: string) {
  return withReadContext(actor, searchId, dealId, async (tx, ctx) => {
    if (isLightRole(ctx.role)) return denied("not_found");
    const rows = await tx.select({ id: participantTable.id, userId: participantTable.userId, role: participantTable.role, name: userTable.name, email: userTable.email })
      .from(participantTable).innerJoin(userTable, eq(userTable.id, participantTable.userId)).where(eq(participantTable.dealId, dealId));
    const active = new Set(ctx.active.map(p => p.id));
    return { ok: true as const, participants: rows.filter(r => active.has(r.id)).map(r => isHousehold(ctx.role) ? r : { name: r.name?.trim() || "Participant", role: r.role }) };
  });
}
export async function listAccessibleSteps(actor: string | null, searchId: string, dealId: string | null = null, options: { actionable?: boolean } = {}) {
  return withReadContext(actor, searchId, dealId, async (tx, ctx) => {
    const rows = await tx.select().from(stepTable).where(and(eq(stepTable.planId, ctx.plan.id), dealId ? eq(stepTable.dealId, dealId) : isNull(stepTable.dealId)));
    const result = [];
    for (const step of rows) {
      if (options.actionable && (ctx.deal?.status === "terminated" || step.status === "done")) continue;
      if (await stepVisible(tx, ctx, step)) result.push(await projectStep(tx, ctx, step));
    }
    if (isLightRole(ctx.role) && !await dealSummaryVisible(tx, ctx)) return denied("not_found");
    return { ok: true as const, steps: result };
  });
}
export async function listAccessibleDocuments(actor: string | null, searchId: string, dealId: string | null = null) {
  return withReadContext(actor, searchId, dealId, async (tx, ctx) => {
    const rows = await tx.select().from(documentTable).where(and(eq(documentTable.planId, ctx.plan.id), dealId ? eq(documentTable.dealId, dealId) : isNull(documentTable.dealId), isNull(documentTable.deletedAt)));
    const result = [];
    for (const doc of rows) if (await documentVisible(tx, ctx, doc)) result.push(projectDocument(ctx, doc));
    if (isLightRole(ctx.role) && result.length === 0 && !await dealSummaryVisible(tx, ctx)) return denied("not_found");
    return { ok: true as const, documents: result };
  });
}
