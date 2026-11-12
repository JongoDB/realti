import { eq, sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "../db/client";
import { plans } from "../db/schema";

export type DomainTx = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];
export type DomainDb = AppDatabase | DomainTx;

// Internal primitive: callers authorize the search before invoking it.
export async function ensurePlan(searchId: string, tx: DomainDb = getDb()) {
  const [existing] = await tx.select().from(plans).where(eq(plans.searchId, searchId));
  if (existing) return existing;
  await tx.execute(sql`insert into plans (search_id, created_at)
    select id, created_at from searches where id = ${searchId}
    on conflict (search_id) do nothing`);
  const [plan] = await tx.select().from(plans).where(eq(plans.searchId, searchId));
  return plan ?? null;
}

// Date validation is shared by commands; SQL dates must not silently normalize invalid dates.
export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// This is a household domain command, with no Plan screen or Server Action in CORE.
export async function updatePlanFacts(actor: string | null, searchId: string, input: unknown) {
  const { z } = await import("zod");
  const { withContext, denied } = await import("../deals/context");
  const { isHousehold } = await import("../roles");
  const boolean = z.boolean().nullable().optional();
  const facts = z.strictObject({
    financing_type: z.enum(["cash", "conventional", "fha", "va", "usda", "other"]).nullable().optional(),
    first_time_buyer: boolean, home_to_sell: boolean, hoa_or_condo: boolean, well: boolean, septic: boolean,
  });
  return withContext(actor, searchId, null, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    const parsed = facts.safeParse(input);
    if (!parsed.success) return denied("validation");
    await tx.update(plans).set({ facts: { ...ctx.plan.facts, ...parsed.data }, updatedAt: new Date() }).where(eq(plans.id, ctx.plan.id));
    return { ok: true as const };
  });
}
