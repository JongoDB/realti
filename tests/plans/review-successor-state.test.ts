import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { planStepOrigins, steps } from "@/lib/db/schema";
import { generatePlan } from "@/lib/plans/generation";
import { readPlanChanges, reviewPlanChange } from "@/lib/plans/review";
import { updateStep } from "@/lib/steps/commands";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

async function fixture() {
  const f = await changesFixture(), pack = f.pack();
  const successor = { ...pack.rules[0], ruleId: "PA.existing.successor", statement: "Existing separate work" };
  f.setPack({ ...pack, release: 2, rules: [...pack.rules, successor] });
  expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
  const [origin] = await f.db.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, f.plan.id), eq(planStepOrigins.semanticKey, successor.ruleId)));
  expect(origin).toBeDefined();
  f.setPack({ ...pack, release: 3, rules: [...pack.rules, successor, { ...successor, version: 2, statement: "New proposed successor", replacesRuleIds: [f.step.sourceRuleKey!] }] });
  return { ...f, successor: origin };
}
async function read(f: Awaited<ReturnType<typeof fixture>>) {
  const view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  return view;
}

describe("docs/specs/plan.md — existing successor changes", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("reload points to the existing successor review and can then reuse its accepted replacement", async () => {
    const f = await fixture(), first = await read(f);
    const predecessor = first.changes.find(row => row.stepId === f.step.id)!;
    const input = { ...mutation(), expectedReviewHash: predecessor.expectedReviewHash, choice: "replace" };
    const oldSteps = (await f.db.select().from(steps)).filter(row => [f.step.id, f.successor.stepId].includes(row.id));
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "stale_review" });
    const reloaded = await read(f), blocked = reloaded.changes.find(row => row.stepId === f.step.id)!;
    expect(blocked.choices).toEqual(["keep"]);
    expect(blocked).toMatchObject({ existingSuccessor: { stepId: f.successor.stepId, requiresReview: true }, notices: expect.arrayContaining([expect.any(String)]) });
    const successor = reloaded.changes.find(row => row.stepId === f.successor.stepId)!;
    expect(successor.choices).toEqual(["keep", "replace"]);
    const updated = await reviewPlanChange(f.people.buyer, f.search.id, successor.stepId, { ...mutation(), expectedReviewHash: successor.expectedReviewHash, choice: "replace" });
    if (!updated.ok || !updated.successorStepId) throw new Error("Existing successor review failed");
    const next = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(next.expectedReviewHash).not.toBe(predecessor.expectedReviewHash);
    expect(next.choices).toEqual(["keep", "replace"]);
    expect(next).toMatchObject({ existingSuccessor: { stepId: updated.successorStepId, requiresReview: false } });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "stale_review" });
    const accepted = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: next.expectedReviewHash, choice: "replace" });
    expect(accepted).toMatchObject({ ok: true, successorStepId: updated.successorStepId });
    expect((await f.db.select().from(steps)).filter(row => [f.step.id, f.successor.stepId].includes(row.id))).toEqual(oldSteps);
    const origins = await f.db.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, f.plan.id), eq(planStepOrigins.semanticKey, f.successor.semanticKey)));
    expect(origins).toHaveLength(2);
    expect(origins.filter(row => !row.supersededAt && !row.dismissedAt && !row.earlierAt)).toHaveLength(1);
  });

  it("offers Keep when the existing successor's current proposal was already kept", async () => {
    const f = await fixture();
    const successor = (await read(f)).changes.find(row => row.stepId === f.successor.stepId)!;
    expect(await reviewPlanChange(f.people.buyer, f.search.id, successor.stepId, { ...mutation(), choice: "keep", expectedReviewHash: successor.expectedReviewHash })).toMatchObject({ ok: true });
    const refreshed = await read(f), predecessor = refreshed.changes.find(row => row.stepId === f.step.id)!;
    expect(refreshed.changes.some(row => row.stepId === f.successor.stepId)).toBe(false);
    expect(predecessor.choices).toEqual(["keep"]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: predecessor.expectedReviewHash })).toMatchObject({ ok: true });
    expect((await read(f)).changes.some(row => [f.step.id, f.successor.stepId].includes(row.stepId))).toBe(false);
  });

  it("also requires review when a matching successor proposal has a changed operative source", async () => {
    const f = await fixture();
    const proposal = (await read(f)).changes.find(row => row.stepId === f.successor.stepId)!;
    const accepted = await reviewPlanChange(f.people.buyer, f.search.id, f.successor.stepId, { ...mutation(), choice: "replace", expectedReviewHash: proposal.expectedReviewHash });
    if (!accepted.ok || !accepted.successorStepId) throw new Error("Existing successor review failed");
    expect(await updateStep(f.people.buyer, f.search.id, accepted.successorStepId, { sourceUrl: "https://example.com/household-source" })).toMatchObject({ ok: true });
    const blocked = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(blocked).toMatchObject({ choices: ["keep"], existingSuccessor: { stepId: accepted.successorStepId, requiresReview: true } });
  });

  it("reuses identical legacy successor evidence without the optional material review hash", async () => {
    const f = await fixture();
    const proposal = (await read(f)).changes.find(row => row.stepId === f.successor.stepId)!;
    const accepted = await reviewPlanChange(f.people.buyer, f.search.id, f.successor.stepId, { ...mutation(), choice: "replace", expectedReviewHash: proposal.expectedReviewHash });
    if (!accepted.ok || !accepted.successorStepId) throw new Error("Existing successor review failed");
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, accepted.successorStepId));
    const legacy = { ...origin.generatedFields }; delete legacy.reviewHash;
    await f.db.update(planStepOrigins).set({ generatedFields: legacy }).where(eq(planStepOrigins.stepId, origin.stepId));
    const predecessor = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(predecessor).toMatchObject({ choices: ["keep", "replace"], existingSuccessor: { stepId: accepted.successorStepId, requiresReview: false } });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: predecessor.expectedReviewHash })).toMatchObject({ ok: true, successorStepId: accepted.successorStepId });
  });
});
