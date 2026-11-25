import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { steps } from "@/lib/db/schema";
import { readPlanChanges, reviewPlanChange } from "@/lib/plans/review";
import { updateStep } from "@/lib/steps/commands";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

describe("docs/specs/plan.md — Unicode generated titles through review", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("replaces with a 200-character generated title and preserves it through a household edit", async () => {
    const f = await changesFixture(), pack = f.pack();
    f.setPack({ ...pack, release: 2, rules: [...pack.rules, { ...pack.rules[0], version: 2, statement: "🏠".repeat(201) }] });
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === f.step.id)!;
    const title = "🏠".repeat(199) + "…";
    expect(change.proposed?.title).toBe(title);
    const replaced = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" });
    expect(replaced).toMatchObject({ ok: true, successorStepId: expect.any(String) });
    if (!replaced.ok || !replaced.successorStepId) throw new Error("Replacement failed");
    expect(await updateStep(f.people.partner, f.search.id, replaced.successorStepId, { reason: "Our household note" })).toMatchObject({ ok: true });
    expect(await updateStep(f.people.partner, f.search.id, replaced.successorStepId, { title: "🏠".repeat(201) })).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(steps).where(eq(steps.id, replaced.successorStepId)))[0]).toMatchObject({ title, reason: "Our household note" });
  });
});
