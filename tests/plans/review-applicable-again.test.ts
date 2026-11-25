import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { plans, planStepOrigins, steps } from "@/lib/db/schema";
import { saveIntake } from "@/lib/plans/intake";
import { generatePlan } from "@/lib/plans/generation";
import { adoptPlanProposal, readPlanChanges, removePlanStep, reviewPlanChange } from "@/lib/plans/review";
import { readStepCompletion } from "@/lib/plans/completion";
import { transitionStep, updateStep } from "@/lib/steps/commands";
import { proposePlan } from "@/lib/plans/proposals";
import { ruleContentHash } from "@/lib/state-rules/model";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

async function fixture(kind: "national" | "state") {
  const f = await changesFixture();
  if (kind === "state") {
    const pack = f.pack();
    f.setPack({ ...pack, release: 2, rules: [...pack.rules, { ...pack.rules[0], ruleId: "PA.financing.work", topic: "buyer_agreement", appliesWhen: { eq: ["household.financing", "conventional"] }, effect: { kind: "task", label: "Check financing documents", requiredDocumentCode: null } }] });
  }
  const key = kind === "national" ? "preapproval" : "PA.financing.work";
  const save = async (value: "cash" | "conventional") => {
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), answers: { "household.financing": value } })).toMatchObject({ ok: true });
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
  };
  await save("conventional");
  const origin = (await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.planId, f.plan.id))).find(row => row.semanticKey === key)!;
  expect(origin).toBeDefined();
  return { ...f, key, save, origin };
}

describe("docs/specs/plan.md — applicable again after Earlier work", () => {
  beforeEach(async () => {
    await resetApp();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(["national", "state"] as const)("offers unchanged %s work for explicit adoption when it applies again, keeping the archive read-only", async kind => {
    const f = await fixture(kind);
    expect(await transitionStep(f.people.buyer, f.search.id, f.origin.stepId, "complete", { ...mutation(), note: "Reviewed our financing preparation" })).toMatchObject({ ok: true });
    await f.save("cash");
    let view = await readPlanChanges(f.people.partner, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === f.origin.stepId)!;
    expect(change).toMatchObject({ causes: ["inapplicable"], choices: ["keep", "earlier"] });
    expect(await reviewPlanChange(f.people.partner, f.search.id, f.origin.stepId, { ...mutation(), choice: "earlier", expectedReviewHash: change.expectedReviewHash })).toMatchObject({ ok: true });
    const [oldStep] = await f.db.select().from(steps).where(eq(steps.id, f.origin.stepId));
    const [oldOrigin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.origin.stepId));
    await f.save("conventional");
    const [plan] = await f.db.select().from(plans).where(eq(plans.id, f.plan.id));
    const pack = f.pack();
    const candidate = proposePlan({ facts: plan.facts, home: f.home, packs: [pack], checks: pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" })), privateUse: true, now: new Date() }).candidates.find(row => row.semanticKey === f.key)!;
    expect(candidate.reviewHash).toBe(f.origin.generatedFields.reviewHash);
    view = await readPlanChanges(f.people.partner, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const proposal = view.proposals.find(row => row.stepId === f.origin.stepId)!;
    expect(proposal).toMatchObject({ semanticKey: f.key, causes: expect.arrayContaining(["applicable_again"]), comparisonOnly: true });
    const input = { ...mutation(), contextKey: proposal.contextKey, semanticKey: proposal.semanticKey, expectedReviewHash: proposal.expectedReviewHash };
    const result = await adoptPlanProposal(f.people.partner, f.search.id, input);
    expect(result).toMatchObject({ ok: true, stepId: f.origin.stepId, successorStepId: expect.any(String) });
    if (!result.ok || !result.successorStepId) throw new Error("Adoption failed");
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId)))[0]).toMatchObject({ status: "todo", completedAt: null, completedByUserId: null });
    expect(await adoptPlanProposal(f.people.partner, f.search.id, input)).toEqual(result);
    await f.save("conventional");
    const origins = await f.db.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, f.plan.id), eq(planStepOrigins.semanticKey, f.key)));
    expect(origins).toHaveLength(2);
    expect(origins.filter(row => !row.earlierAt && !row.supersededAt && !row.dismissedAt)).toHaveLength(1);
    expect((await f.db.select().from(steps).where(eq(steps.id, oldStep.id)))[0]).toEqual(oldStep);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, oldStep.id)))[0]).toEqual(oldOrigin);
    expect(await updateStep(f.people.buyer, f.search.id, oldStep.id, { title: "Restore old work" })).toEqual({ ok: false, code: "step_read_only" });
  });

  it.each(["national", "state"] as const)("never offers a dismissed %s tombstone again", async kind => {
    const f = await fixture(kind);
    const completion = await readStepCompletion(f.people.buyer, f.search.id, f.origin.stepId);
    if (!completion.ok) throw new Error(completion.code);
    expect(await removePlanStep(f.people.buyer, f.search.id, f.origin.stepId, { ...mutation(), expectedVersion: completion.view.version })).toMatchObject({ ok: true });
    await f.save("cash"); await f.save("conventional");
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    expect([...view.changes, ...view.proposals].some(row => row.stepId === f.origin.stepId)).toBe(false);
    const origins = await f.db.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, f.plan.id), eq(planStepOrigins.semanticKey, f.key)));
    expect(origins).toHaveLength(1);
    expect(origins[0]).toMatchObject({ dismissedAt: expect.any(Date), earlierAt: null, supersededAt: null });
  });
});
