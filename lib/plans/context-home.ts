import { and, eq } from "drizzle-orm";
import { homes, type PlanFacts } from "../db/schema";
import type { Context } from "../deals/context";
import type { DomainTx } from "./commands";
import { readIntake } from "./model";

// Shared context selection only; callers retain their existing admission and
// Plan locks. This module is also used by CORE outside Next's RSC loader.
export function currentPlanHomeId(ctx: Pick<Context, "dealRows"> & { plan: { facts: PlanFacts } }) {
  const active = ctx.dealRows.find(deal => deal.status === "under_contract");
  return active ? active.homeId : readIntake(ctx.plan.facts).contextHomeId;
}
export async function readPlanHome(tx: DomainTx, ctx: Pick<Context, "searchId" | "plan" | "dealRows">) {
  const homeId = currentPlanHomeId(ctx);
  const [home] = homeId ? await tx.select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, ctx.searchId))) : [];
  return home ?? null;
}
