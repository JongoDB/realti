import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { planEvents, plans, steps } from "../../lib/db/schema";
import { envelopeFixture } from "./fixtures";

export const emptyDateDerivation = { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null };
export async function datedReminderFixture(count = 3, email = "reminder-owner@example.com", on?: string) {
  const base = await envelopeFixture(count, email);
  const db = getDb();
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, base.searchId));
  if (on) await db.update(steps).set({ dueOn: on }).where(eq(steps.planId, plan.id));
  const rows = await db.select().from(steps).where(eq(steps.planId, plan.id));
  await db.insert(planEvents).values(rows.map(step => ({ planId: plan.id, stepId: step.id, actorUserId: base.owner.id, actorRole: "buyer", event: "step.date_changed" as const, createdAt: new Date(),
    payload: { contextKey: "household", semanticKey: "manual", fields: ["dueOn"], newDate: step.dueOn, newDerivation: emptyDateDerivation } })));
  return { ...base, db, plan, steps: rows };
}
