import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { requireMember } from "../../authz";
import { isPgUuid } from "../../data-rights/uuid";
import { getDb } from "../../db/client";
import { plans, steps } from "../../db/schema";

export async function admitPlanSearch(actor: string | null, searchId: string) {
  const access = await requireMember(actor, searchId);
  if (!access.ok) return access;
  if (access.role !== "buyer" && access.role !== "partner" && access.role !== "realtor") {
    return { ok: false as const, code: "not_found" as const };
  }
  return { ok: true as const, userId: access.userId, role: access.role };
}

// Scope admission is independent of lifecycle and proposal eligibility. Those
// checks belong to the commands, after an existing receipt can be replayed.
export async function admitPlanStep(actor: string | null, searchId: string, stepId: string) {
  const access = await admitPlanSearch(actor, searchId);
  if (!access.ok) return access;
  if (!isPgUuid(stepId)) return { ok: false as const, code: "not_found" as const };
  const [step] = await getDb().select({ id: steps.id }).from(steps).innerJoin(plans, eq(plans.id, steps.planId)).where(and(
    eq(steps.id, stepId), eq(plans.searchId, searchId),
    sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id = ${access.userId} and search_id = ${searchId}::uuid and removed_at is null and role = ${access.role})`,
  ));
  if (!step || access.role === "realtor") return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, userId: access.userId, role: access.role };
}
