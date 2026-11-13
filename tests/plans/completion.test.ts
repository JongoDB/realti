import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, steps } from "../../lib/db/schema";
import { createStep, transitionStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — completion and collaboration (RLT-46)", () => {
  beforeEach(resetApp);
  it("partner completes professional work with a note and actual actor", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss pre-approval", reason: "Confirm next steps with the lender", ownerRole: "lender", domain: "financing",
    });
    if (!created.ok) throw new Error(created.code);
    const result = await transitionStep(f.people.partner, f.search.id, created.stepId, "complete", {
      mutationId: crypto.randomUUID(), note: "  Discussed the paperwork with our lender.  ",
    });
    expect(result).toMatchObject({ ok: true, step: { status: "done", ownerRole: "lender", assignedUserId: null, completedByUserId: f.people.partner } });
    const [step] = await f.db.select().from(steps).where(eq(steps.id, created.stepId));
    const [event] = await f.db.select().from(planEvents);
    expect(event).toMatchObject({ stepId: step.id, actorUserId: f.people.partner, actorRole: "partner", event: "step.completed",
      createdAt: step.completedAt, payload: { note: "Discussed the paperwork with our lender.", status: "done", contextKey: `manual:${step.id}`, semanticKey: `manual:${step.id}` } });
  });
});
