import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planCopy } from "../../lib/copy/plan";
import { homes, participants, planEvents, planStepOrigins, ruleChecks, ruleStatusEvents, ruleStatusProjection, stateReadiness, steps } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { usePlanHome as selectPlanHome } from "../../lib/plans/intake";
import { generatePlan, readPlanPreview } from "../../lib/plans/generation";
import { contextKey } from "../../lib/plans/proposals";
import { readPlanChanges, reviewPlanChange } from "../../lib/plans/review";
import * as ruleEvaluation from "../../lib/state-rules/evaluate";
import { statePackSchema } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { transitionStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const now = new Date("2026-11-26T12:00:00Z");
const localText = "Local rule not on file: ask your title company.";
const mutation = () => ({ mutationId: crypto.randomUUID() });

async function fixture() {
  // Actual candidate, not synthetic checked guidance. Import grants no pass,
  // confirmation or readiness; all downstream policy and CORE writes are real.
  const candidate = statePackSchema.parse(JSON.parse(readFileSync(new URL("../../data/state-packs/PA/3.json", import.meta.url), "utf8")));
  const f = await commandFixture();
  const client = (f.db as unknown as { $client: PGlite }).$client;
  await importStatePack(candidate, { apply: true, databaseUrl: "postgresql://localhost/rlt43-isolated-pglite", importedBy: f.people.buyer, connect: async () => client });
  // Synthetic household and unresolved-in-the-pack municipal tuple only. This
  // fixture is never a claim that this identifier is a real civic address.
  const [home] = await f.db.update(homes).set({
    jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42",
    countyFips: "42003", countyName: "Allegheny County", countySubdivisionGeoid: "4200399999", countySubdivisionName: "Fixture municipality",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", placeStatus: "unavailable", resolvedAt: now.toISOString() },
  }).where(eq(homes.id, f.home.id)).returning();
  return { ...f, home, candidate };
}

async function localRows(f: Awaited<ReturnType<typeof fixture>>) {
  return f.db.select({ step: steps, origin: planStepOrigins }).from(steps).innerJoin(planStepOrigins, eq(planStepOrigins.stepId, steps.id))
    .where(and(eq(planStepOrigins.contextKey, contextKey(f.home)), eq(steps.title, localText)));
}
async function build(f: Awaited<ReturnType<typeof fixture>>) {
  expect(await selectPlanHome(f.people.partner, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).toMatchObject({ ok: true });
  const rows = await localRows(f);
  expect(rows).toHaveLength(1);
  return rows[0];
}
async function sharedState(f: Awaited<ReturnType<typeof fixture>>) {
  return {
    checks: await f.db.select().from(ruleChecks), statusEvents: await f.db.select().from(ruleStatusEvents),
    projection: await f.db.select().from(ruleStatusProjection), readiness: await f.db.select().from(stateReadiness),
  };
}
function causeMetadataFixture() {
  let causes = ["Resale inspection/certificate", "Transfer tax"];
  const create = ruleEvaluation.createRuleEngine;
  // Only a presentation-list input is substituted. The real engine still
  // determines all gaps/applicability; no tax zero, check or authority is made.
  // RULES' separate tests own deriving this list from changed coverage.
  vi.spyOn(ruleEvaluation, "createRuleEngine").mockImplementation((...args) => {
    const engine = create(...args);
    return { ...engine, evaluateRules(...inputs) {
      const result = engine.evaluateRules(...inputs);
      return { ...result, gaps: result.gaps.map(gap => gap.text === localText ? { ...gap, coverageCauses: [...causes] } : gap) };
    } };
  });
  return { resolveTax: () => { causes = ["Resale inspection/certificate"]; } };
}

describe("docs/specs/state-pa.md and docs/specs/plan.md — RLT-43 local requirements through CORE", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    vi.stubEnv("RULES_LIVE_ENABLED", "false"); vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    await resetApp();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("An uncovered PA municipality gets an owned local-rule Ask Step", async () => {
    const f = await fixture();
    expect(f.candidate.coverage.localTopics).toContainEqual(expect.objectContaining({ topic: "disclosure", scopeField: "countySubdivisionGeoid" }));
    expect(f.candidate.coverage.topics.some(row => row.topic === "disclosure" && Object.keys(row.scope).length === 1)).toBe(true);
    expect(await selectPlanHome(f.people.partner, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).toMatchObject({ ok: true });
    const rows = await localRows(f);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      step: { title: localText, ownerRole: "buyer", domain: "general", assignedUserId: null, dealId: null, status: "todo",
        dueOn: null, countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null },
      origin: { originKind: "gap", contextKey: contextKey(f.home), phase: "pre_offer", generatedFields: { askRole: "title" } },
    });
    expect(rows[0].step.reason).toBe("Some information is not on file. Ask your title company to confirm it before relying on this part of the Plan. Missing guidance: Excise tax; Recordation tax; Resale inspection/certificate; Transfer tax.");
  });

  it("retains the exact existing reason for unrelated gaps with no cause metadata", () => {
    expect(planCopy.gapReason("lender")).toBe("Some information is not on file. Ask your lender to confirm it before relying on this part of the Plan.");
  });

  it("repeated Build and Refresh reuse the same property-context follow-up and write no duplicate origins or events", async () => {
    const f = await fixture();
    const first = await build(f);
    const initialSteps = await f.db.select().from(steps), initialOrigins = await f.db.select().from(planStepOrigins), initialEvents = await f.db.select().from(planEvents);
    expect(await generatePlan(f.people.buyer, f.search.id, mutation())).toMatchObject({ ok: true });
    expect(await generatePlan(f.people.partner, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect(await localRows(f)).toEqual([first]);
    expect(await f.db.select().from(steps)).toEqual(initialSteps);
    expect(await f.db.select().from(planStepOrigins)).toEqual(initialOrigins);
    expect(await f.db.select().from(planEvents)).toEqual(initialEvents);
  });

  it("household completion needs no title adoption and neither confirms shared coverage nor clears the retained local gap", async () => {
    const f = await fixture(), row = await build(f);
    expect((await f.db.select().from(participants)).filter(person => person.role === "title" || person.role === "attorney")).toEqual([]);
    const before = await sharedState(f);
    expect(before.checks).toEqual([]);
    expect(await transitionStep(f.people.partner, f.search.id, row.step.id, "complete", { ...mutation(), note: "Recorded our local-tax and resale questions for the title company." }))
      .toMatchObject({ ok: true, step: { status: "done", completedByUserId: f.people.partner, ownerRole: "buyer", assignedUserId: null } });
    const completed = (await localRows(f))[0];
    expect(completed.origin).toEqual(row.origin);
    expect(completed.step.completedAt).toEqual(now);
    const preview = await readPlanPreview(f.people.buyer, f.search.id, f.home.id);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.code);
    expect(preview.steps.filter(step => step.title === localText)).toHaveLength(1);
    expect(await generatePlan(f.people.partner, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect((await localRows(f))[0].step).toEqual(completed.step);
    expect(await sharedState(f)).toEqual(before);
  });

  it("keeps existing CORE household access guards around local follow-up work", async () => {
    const f = await fixture(), row = await build(f);
    const before = await f.db.select().from(planEvents);
    for (const actor of [f.people.family, f.people.other, f.people.title]) {
      expect(await transitionStep(actor, f.search.id, row.step.id, "complete", { ...mutation(), note: "Forbidden attempt" })).toEqual({ ok: false, code: "not_found" });
    }
    expect(await generatePlan(f.people.agent, f.search.id, mutation())).toEqual({ ok: false, code: "forbidden" });
    expect(await readPlanPreview(f.people.family, f.search.id, f.home.id)).toEqual({ ok: false, code: "not_found" });
    expect((await localRows(f))[0]).toEqual(row);
    expect(await f.db.select().from(planEvents)).toEqual(before);
  });

  it.each(["todo", "done"] as const)("a cause-set change preserves the existing %s Step until explicit 45b review, and Keep suppresses the unchanged proposal", async status => {
    const causes = causeMetadataFixture(), f = await fixture(), original = await build(f);
    if (status === "done") expect(await transitionStep(f.people.partner, f.search.id, original.step.id, "complete", mutation())).toMatchObject({ ok: true });
    const saved = (await localRows(f))[0];
    causes.resolveTax();
    expect(await generatePlan(f.people.partner, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect(await localRows(f)).toEqual([saved]);
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error(review.code);
    const change = review.changes.find(change => change.stepId === saved.step.id);
    expect(change).toBeDefined();
    expect(change?.causes).toContain("evidence_changed");
    expect(change?.choices).toEqual(["keep", "replace"]);
    expect(change?.proposed?.reason).toMatch(/Resale inspection\s*\/\s*certificate/i);
    expect(change?.proposed?.reason).not.toMatch(/Transfer tax/i);
    expect(saved.step.reason).toMatch(/Transfer tax/i);
    if (!change) throw new Error("Missing cause-set review");
    expect(await reviewPlanChange(f.people.buyer, f.search.id, saved.step.id, { ...mutation(), choice: "keep", expectedReviewHash: change.expectedReviewHash })).toMatchObject({ ok: true, successorStepId: null });
    const kept = (await localRows(f))[0];
    expect(kept.step).toEqual(saved.step);
    expect(kept.origin.generatedFields).toEqual(saved.origin.generatedFields);
    const after = await readPlanChanges(f.people.buyer, f.search.id);
    expect(after.ok).toBe(true);
    if (!after.ok) throw new Error(after.code);
    expect(after.changes.some(change => change.stepId === saved.step.id)).toBe(false);
    expect(await generatePlan(f.people.partner, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect((await localRows(f))[0].step).toEqual(saved.step);
  });

  it("explicit replacement uses existing 45b history and preserves one active semantic origin after a completed gap's causes change", async () => {
    const causes = causeMetadataFixture(), f = await fixture(), original = await build(f);
    expect(await transitionStep(f.people.partner, f.search.id, original.step.id, "complete", mutation())).toMatchObject({ ok: true });
    const completed = (await localRows(f))[0];
    causes.resolveTax();
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error(review.code);
    const change = review.changes.find(change => change.stepId === completed.step.id);
    expect(change?.proposed?.reason).toMatch(/Resale inspection\s*\/\s*certificate/i);
    if (!change) throw new Error("Missing cause-set review");
    const result = await reviewPlanChange(f.people.buyer, f.search.id, completed.step.id, { ...mutation(), choice: "replace", expectedReviewHash: change.expectedReviewHash });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    expect(result.successorStepId).not.toBeNull();
    const rows = await localRows(f), predecessor = rows.find(row => row.step.id === completed.step.id), active = rows.filter(row => !row.origin.supersededAt && !row.origin.earlierAt && !row.origin.dismissedAt);
    expect(predecessor?.step).toEqual(completed.step);
    expect(predecessor?.origin.supersededAt).not.toBeNull();
    expect(active).toHaveLength(1);
    expect(active[0].origin.semanticKey).toBe(completed.origin.semanticKey);
    expect(active[0].step).toMatchObject({ id: result.successorStepId, status: "todo", completedAt: null, completedByUserId: null });
    expect(active[0].step.reason).toMatch(/Resale inspection\s*\/\s*certificate/i);
    expect(active[0].step.reason).not.toMatch(/Transfer tax/i);
  });
});
