import { and, eq } from "drizzle-orm";
import { homes, planStepOrigins } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { addressKey } from "../jurisdictions/model";
import type { DomainTx } from "./commands";
import { readPlanHome } from "./context-home";

export type StepReadOnlyReason = "superseded" | "dismissed" | "earlier" | "inactive_context";

// Callers authorize the Step first. This is a pure read of lifecycle state;
// changing homes never archives or restores stored work.
export type LifecyclePrefetch = { planId: string; stepId: string; origin: typeof planStepOrigins.$inferSelect | null; home: typeof homes.$inferSelect | null };
export async function stepReadOnlyReason(tx: DomainTx, ctx: Context, step: Step, prefetched?: LifecyclePrefetch): Promise<StepReadOnlyReason | null> {
  if (prefetched && (prefetched.planId !== ctx.plan.id || prefetched.stepId !== step.id || step.planId !== ctx.plan.id
    || (prefetched.origin && (prefetched.origin.stepId !== step.id || prefetched.origin.planId !== ctx.plan.id))
    || (prefetched.home && prefetched.home.searchId !== ctx.searchId))) throw new Error("lifecycle_prefetch_mismatch");
  const origin = prefetched ? prefetched.origin : (await tx.select().from(planStepOrigins)
    .where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id))))[0];
  if (!origin) return null;
  if (origin.supersededAt) return "superseded";
  if (origin.dismissedAt) return "dismissed";
  if (origin.earlierAt) return "earlier";
  if (origin.contextKey === "household") return null;
  const home = prefetched ? prefetched.home : await readPlanHome(tx, ctx);
  return home && origin.contextKey === `home:${home.id}:${addressKey(home)}` ? null : "inactive_context";
}
