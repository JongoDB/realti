import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { planEvents, plans } from "../db/schema";

// Plan-wide payloads and recorder attribution are visible only to the household.
// Reads must not provision legacy Plans or reconcile professional participants.
export async function readPlanHistory(actor: string | null, searchId: string) {
  const access = await requireMember(actor, searchId, ["buyer", "partner", "family"]);
  if (!access.ok) return access;
  if (access.role === "family") return { ok: false as const, code: "not_found" as const };
  const db = getDb();
  const [plan] = await db.select({ id: plans.id }).from(plans).where(eq(plans.searchId, searchId));
  if (!plan) return { ok: true as const, events: [] };
  const events = await db.select().from(planEvents).where(eq(planEvents.planId, plan.id)).orderBy(
    asc(planEvents.createdAt),
    sql`coalesce(${planEvents.parentEventId}, ${planEvents.id})`,
    sql`case when ${planEvents.parentEventId} is null then 0 else 1 end`,
    asc(planEvents.id),
  );
  return { ok: true as const, events };
}
