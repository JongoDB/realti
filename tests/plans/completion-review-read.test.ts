import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readStepCompletion } from "../../lib/plans/completion";
import { createStep, transitionStep } from "../../lib/steps/commands";
import { planEvents, plans, searches, memberships } from "../../lib/db/schema";
import { professionalRoles, workspaceRoleLabels } from "../../lib/roles";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

const cases = professionalRoles.flatMap(ownerRole => (["buyer", "partner"] as const).map(actor => ({ ownerRole, actor })));
describe("docs/specs/plan.md — reviewed completion read model", () => {
  beforeEach(resetApp);
  it.each(cases)("$actor completes $ownerRole work and sees its display role in current completion and history", async ({ ownerRole, actor }) => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole, domain: "general" });
    if (!created.ok) throw new Error(created.code);
    expect(await transitionStep(f.people[actor], f.search.id, created.stepId, "complete", { note: "Discussed the work" })).toMatchObject({ ok: true, step: { ownerRole, assignedUserId: null, completedByUserId: f.people[actor] } });
    const read = await readStepCompletion(f.people[actor], f.search.id, created.stepId);
    expect(read).toMatchObject({ ok: true, view: { completed: { ownerRole: workspaceRoleLabels[ownerRole] }, history: [{ event: "step.completed", ownerRole: workspaceRoleLabels[ownerRole] }] } });
  });
  it("does not expose Plan-wide events with a step id to professional history", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    await transitionStep(f.people.buyer, f.search.id, created.stepId, "complete");
    const [completed] = await f.db.select().from(planEvents);
    await f.db.insert(planEvents).values({ planId: completed.planId, stepId: created.stepId, actorUserId: f.people.buyer, actorRole: "buyer", event: "plan.step_removed", payload: { contextKey: "household", semanticKey: "private", note: "HOUSEHOLD ONLY" } });
    const read = await readStepCompletion(f.people.agent, f.search.id, created.stepId);
    expect(read).toMatchObject({ ok: true, view: { history: [{ event: "step.completed" }] } });
    expect(JSON.stringify(read)).not.toContain("HOUSEHOLD ONLY");
  });
  it("loads the Plan context only once for its read and permission hint", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const context = await import("../../lib/deals/context");
    const spy = vi.spyOn(context, "planContext");
    try {
      expect(await readStepCompletion(f.people.partner, f.search.id, created.stepId)).toMatchObject({ ok: true, view: { canChange: true } });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });
  it("wrong-scope legacy searches return not_found without provisioning a Plan", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Other search work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const [legacy] = await f.db.insert(searches).values({ ownerUserId: f.people.other, name: "Legacy search without a Plan" }).returning();
    await f.db.insert(memberships).values([
      { searchId: legacy.id, userId: f.people.other, role: "buyer" },
      { searchId: legacy.id, userId: f.people.partner, role: "partner" },
    ]);
    expect(await readStepCompletion(f.people.partner, legacy.id, created.stepId)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(plans).where(eq(plans.searchId, legacy.id))).toHaveLength(0);
  });

});
