import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes, plans, planEvents, planStepOrigins, steps } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { saveHome } from "../../lib/homes/commands";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { resetTables } from "./session";
import { addUser, cookieFor } from "./seed-rest";

export async function seedPlanPreview() {
  await resetTables();
  const buyer = await addUser("Bea", "buyer@example.com");
  const created = await createSearch(buyer, "Plan test search");
  if (!created.ok) throw new Error(created.code);
  const saved = [];
  for (const [index, addressLine] of ["118 Dogwood Hollow Rd", "246 Saddle Creek Rd"].entries()) {
    const result = await saveHome(buyer, created.searchId, { url: `https://example.com/plan-fixture-${index}`, facts: { addressLine } });
    if (!result.ok) throw new Error(result.code);
    const [home] = await getDb().select().from(homes).where(eq(homes.id, result.homeId));
    saved.push(home);
  }
  const [first, other] = saved;
  execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/ui/create-plan-context.ts", "--apply", buyer, created.searchId, first.id], {
    encoding: "utf8", env: localNodeEnv(process.env),
  });
  return { buyer, searchId: created.searchId, first, other, cookie: await cookieFor(buyer) };
}

export async function planSnapshot(searchId: string) {
  const db = getDb();
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, searchId));
  if (!plan) throw new Error("Plan fixture missing");
  const [stepRows, originRows, eventRows] = await Promise.all([
    db.select().from(steps).where(eq(steps.planId, plan.id)).orderBy(steps.id),
    db.select().from(planStepOrigins).where(eq(planStepOrigins.planId, plan.id)).orderBy(planStepOrigins.stepId),
    db.select().from(planEvents).where(eq(planEvents.planId, plan.id)).orderBy(planEvents.id),
  ]);
  return { plan, steps: stepRows, origins: originRows, events: eventRows };
}
