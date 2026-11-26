import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships, planEvents, planStepOrigins, steps } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { databaseUrl } from "./env.mjs";
import { fenceDeleteSearch } from "./seed-delete-search";
import { planSnapshot, seedPlanPreview } from "./seed-plan";
import { addUser, cookieFor } from "./seed-rest";

export const layoutHistoryNote = "Reviewed the checklist together. LAYOUT_HISTORY_HOUSEHOLD_ONLY";

// These writes only prepare the existing local Playwright database; no production adapter runs.
export async function seedPlanLayout() {
  if (process.env.DATABASE_URL !== databaseUrl) throw new Error("local_fixture_database_required");
  const base = await seedPlanPreview();
  const users = {
    buyer: base.buyer,
    partner: await addUser("Pat", "plan-layout-partner@example.com"),
    realtor: await addUser("Rae", "plan-layout-agent@example.com"),
    family: await addUser("Gran", "plan-layout-family@example.com"),
    outsider: await addUser("Nia", "plan-layout-outsider@example.com"),
  };
  await getDb().insert(memberships).values((["partner", "realtor", "family"] as const).map(role => ({
    searchId: base.searchId, userId: users[role], role,
  })));
  const otherSearch = await createSearch(users.outsider, "Other household Plan");
  if (!otherSearch.ok) throw new Error(otherSearch.code);
  const snapshot = await planSnapshot(base.searchId);
  function generated(key: string) {
    const origin = snapshot.origins.find(row => row.semanticKey === key);
    const step = snapshot.steps.find(row => row.id === origin?.stepId);
    if (!origin || !step) throw new Error(`missing_plan_layout_fixture:${key}`);
    return { ...step, origin };
  }
  const completed = generated("buyer_agreement"), earlier = generated("assistance"), professional = generated("title_contact");
  const at = new Date();
  await getDb().update(steps).set({ status: "done", completedAt: at, completedByUserId: base.buyer, updatedAt: at }).where(eq(steps.id, completed.id));
  await getDb().insert(planEvents).values({
    planId: snapshot.plan.id, stepId: completed.id, actorUserId: base.buyer, actorRole: "buyer", event: "step.completed", createdAt: at,
    payload: { contextKey: completed.origin.contextKey, semanticKey: completed.origin.semanticKey, status: "done", ownerRole: completed.ownerRole, note: layoutHistoryNote },
  });
  await getDb().update(planStepOrigins).set({ earlierAt: at }).where(eq(planStepOrigins.stepId, earlier.id));
  await getDb().insert(planEvents).values({
    planId: snapshot.plan.id, stepId: earlier.id, actorUserId: base.buyer, actorRole: "buyer", event: "plan.change_reviewed", createdAt: at,
    payload: { command: "review", contextKey: earlier.origin.contextKey, semanticKey: earlier.origin.semanticKey, choice: "earlier" },
  });
  // A valid household owner edit makes completion exercise the professional-note workflow.
  await getDb().update(steps).set({ ownerRole: "lender", updatedAt: at }).where(eq(steps.id, professional.id));
  return {
    ...base, users, completed, earlier, professional, otherSearchId: otherSearch.searchId,
    cookies: {
      buyer: base.cookie, partner: await cookieFor(users.partner), realtor: await cookieFor(users.realtor),
      family: await cookieFor(users.family), outsider: await cookieFor(users.outsider),
    },
  };
}

export type PlanLayoutFixture = Awaited<ReturnType<typeof seedPlanLayout>>;
export const planPath = (fixture: PlanLayoutFixture) => `/s/${fixture.searchId}/plan`;
export const stepPath = (fixture: PlanLayoutFixture, stepId: string, section = "steps") => `${planPath(fixture)}/steps/${stepId}?section=${section}`;

export async function fencePlanLayout(fixture: PlanLayoutFixture) {
  await fenceDeleteSearch(fixture.searchId, fixture.users.buyer);
}

export async function reviseLayoutStep(stepId: string, title: string) {
  await getDb().update(steps).set({ title, updatedAt: new Date(Date.now() + 1000) }).where(eq(steps.id, stepId));
}

export async function removeLayoutMembership(fixture: PlanLayoutFixture) {
  const rows = await getDb().select().from(memberships).where(eq(memberships.searchId, fixture.searchId));
  const member = rows.find(row => row.userId === fixture.users.partner);
  if (!member) throw new Error("missing_plan_layout_partner");
  await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.id, member.id));
}

export async function addLongLayoutStep(fixture: PlanLayoutFixture) {
  const id = randomUUID();
  await getDb().insert(steps).values({
    id, planId: (await planSnapshot(fixture.searchId)).plan.id, title: "Confirm the household checklist before moving forward with this saved home",
    reason: "Ask your agent or attorney to explain the next steps. ".repeat(35), domain: "general", ownerRole: "buyer", sourceKind: "manual", createdByUserId: fixture.users.buyer,
  });
  return id;
}

export async function driftLayoutSource(fixture: PlanLayoutFixture) {
  const snapshot = await planSnapshot(fixture.searchId);
  const origin = snapshot.origins.find(row => row.semanticKey === "cash_to_close");
  const step = snapshot.steps.find(row => row.id === origin?.stepId);
  if (!step || !origin) throw new Error("missing_plan_layout_source_step");
  await getDb().update(steps).set({
    sourceUrl: "https://example.com/household-source-edit", sourceQuote: "Household-edited source quote.", updatedAt: new Date(),
  }).where(eq(steps.id, step.id));
  return { ...step, origin };
}
