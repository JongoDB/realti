import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { notificationRuntime, plans, steps } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { savePreferences } from "../../lib/notifications/preferences";
import type { EnvelopeDependencies } from "../../lib/notifications/envelopes";
import { insertUser } from "../helpers/db";

export function fakeEligibility(): EnvelopeDependencies["evaluate"] {
  return async (tx, opportunity) => {
    if (!opportunity.stepId) return null;
    const [step] = await tx.select().from(steps).where(eq(steps.id, opportunity.stepId));
    if (!step || step.status === "done") return null;
    return { fingerprint: createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex") };
  };
}
export async function envelopeFixture(count = 3) {
  const db = getDb();
  const owner = await insertUser("envelope-owner@example.com");
  const search = await createSearch(owner.id, "PRIVATE-HOUSEHOLD-CANARY");
  if (!search.ok) throw new Error("fixture search");
  await savePreferences(owner.id, search.searchId, { reminders: true, digest: false, copies: false });
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, search.searchId));
  const rows = await db.insert(steps).values(Array.from({ length: count }, () => ({ planId: plan.id, title: "PRIVATE-STEP-CANARY", reason: "PRIVATE-REASON-CANARY", domain: "general", ownerRole: "buyer", sourceKind: "manual", dueOn: "2026-11-12" }))).returning();
  const opportunities = rows.map(step => ({ kind: "reminder" as const, stepId: step.id, dueOn: "2026-11-12", lead: 0 as const,
    expiresAt: new Date("2026-11-13T00:00:00Z"), fingerprint: createHash("sha256").update(JSON.stringify([step.id, step.dueOn, step.status])).digest("hex") }));
  return { owner, searchId: search.searchId, opportunities };
}
export async function selectedRuntime() {
  const now = new Date();
  const token = crypto.randomUUID();
  await getDb().insert(notificationRuntime).values({ id: 1 }).onConflictDoNothing();
  await getDb().update(notificationRuntime).set({ senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1, leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 330_000) }).where(eq(notificationRuntime.id, 1));
  return { token, generation: 1 };
}
