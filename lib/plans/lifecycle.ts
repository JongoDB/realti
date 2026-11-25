import { and, eq } from "drizzle-orm";
import { planStepOrigins } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { addressKey } from "../jurisdictions/model";
import type { DomainTx } from "./commands";
import { readPlanHome } from "./context-home";

export type StepReadOnlyReason = "superseded" | "dismissed" | "earlier" | "inactive_context";

// Callers authorize the Step first. This is a pure read of lifecycle state;
// changing homes never archives or restores stored work.
export async function stepReadOnlyReason(tx: DomainTx, ctx: Context, step: Step): Promise<StepReadOnlyReason | null> {
  const [origin] = await tx.select().from(planStepOrigins)
    .where(and(eq(planStepOrigins.stepId, step.id), eq(planStepOrigins.planId, ctx.plan.id)));
  if (!origin) return null;
  if (origin.supersededAt) return "superseded";
  if (origin.dismissedAt) return "dismissed";
  if (origin.earlierAt) return "earlier";
  if (origin.contextKey === "household") return null;
  const home = await readPlanHome(tx, ctx);
  return home && origin.contextKey === `home:${home.id}:${addressKey(home)}` ? null : "inactive_context";
}
