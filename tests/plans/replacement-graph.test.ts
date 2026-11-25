import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { steps } from "@/lib/db/schema";
import { generatePlan, readPlanPreview } from "@/lib/plans/generation";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

describe("docs/specs/plan.md — one-to-one replacement boundaries", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(["multiple_predecessors", "multiple_successors"] as const)("holds %s for review even when no predecessor Step was built", async kind => {
    const f = await changesFixture();
    const current = f.pack();
    const replacement = (id: string, predecessors: string[]) => ({ ...current.rules[0], ruleId: id, replacesRuleIds: predecessors,
      effect: { kind: "task" as const, label: "Review changed work", requiredDocumentCode: null },
    });
    const next = kind === "multiple_predecessors"
      ? [replacement("PA.many.before", ["PA.not.generated.one", "PA.not.generated.two"])]
      : [replacement("PA.successor.one", ["PA.not.generated.one"]), replacement("PA.successor.two", ["PA.not.generated.one"])];
    f.setPack({ ...current, release: 2, rules: [...current.rules, ...next] });
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    const after = await f.db.select().from(steps).where(eq(steps.planId, f.plan.id));
    expect(after.filter(row => next.some(candidate => candidate.ruleId === row.sourceRuleKey))).toEqual([]);
    expect(after.find(row => row.id === f.step.id)).toBeDefined();
    const preview = await readPlanPreview(f.people.buyer, f.search.id);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("Fixture preview failed");
    expect(preview.reviewGaps).toHaveLength(1);
    expect(preview.reviewGaps[0]).toContain("Ask your agent or attorney");
  });
});
