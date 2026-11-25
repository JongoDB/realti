import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { listAccessibleSteps, requireStepAccess } from "@/lib/authz";
import { homes, planEvents, planStepOrigins, steps } from "@/lib/db/schema";
import { createStep, deleteStep, transitionStep, updateStep } from "@/lib/steps/commands";
import { readStepCompletion } from "@/lib/plans/completion";
import { resetApp } from "../helpers/db";
import { changesFixture } from "./changes-fixtures";

const readOnly = { ok: false, code: "step_read_only" };
const states = ["superseded", "dismissed", "earlier", "inactive_context"] as const;
async function archive(f: Awaited<ReturnType<typeof changesFixture>>, state: typeof states[number]) {
  if (state === "inactive_context") await f.db.update(homes).set({ addressLine: "Changed address" }).where(eq(homes.id, f.home.id));
  else await f.db.update(planStepOrigins).set(state === "superseded" ? { supersededAt: new Date() } : state === "dismissed" ? { dismissedAt: new Date() } : { earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
}

describe("docs/specs/plan.md — CORE generated Step lifecycle", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(states)("guards every fresh mutation and actionable/hint read for %s work", async state => {
    const f = await changesFixture();
    await updateStep(f.people.buyer, f.search.id, f.step.id, { ownerRole: "agent", assignedUserId: f.people.agent });
    await archive(f, state);
    const before = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const beforeEvents = await f.db.select().from(planEvents);
    for (const actor of [f.people.buyer, f.people.partner]) {
      for (const patch of [{}, { title: "Archive edit" }, { ownerRole: "buyer", assignedUserId: actor }, { dueOn: "2026-12-01" }])
        expect(await updateStep(actor, f.search.id, f.step.id, patch)).toEqual(readOnly);
      for (const action of ["start", "complete", "reopen"] as const) {
        expect(await transitionStep(actor, f.search.id, f.step.id, action, { note: "Reviewed" })).toEqual(readOnly);
        expect(await requireStepAccess(actor, f.search.id, f.step.id, action)).toEqual(readOnly);
      }
      const view = await readStepCompletion(actor, f.search.id, f.step.id);
      expect(view).toMatchObject({ ok: true, view: { canChange: false, canReset: false } });
      const actionable = await listAccessibleSteps(actor, f.search.id, null, { actionable: true, mode: "render" });
      expect(actionable.ok && actionable.steps.some(row => row.id === f.step.id)).toBe(false);
      expect(await requireStepAccess(actor, f.search.id, f.step.id, "read")).toMatchObject({ ok: true });
    }
    expect(await transitionStep(f.people.agent, f.search.id, f.step.id, "complete")).toEqual(readOnly);
    expect(await updateStep(f.people.agent, f.search.id, f.step.id, { title: "Forbidden" })).toEqual({ ok: false, code: "forbidden" });
    expect(await deleteStep(f.people.agent, f.search.id, f.step.id)).toEqual({ ok: false, code: "forbidden" });
    for (const role of ["family", "other"]) expect(await deleteStep(f.people[role], f.search.id, f.step.id)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(steps).where(eq(steps.id, f.step.id))).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
  });

  it.each(["active", ...states] as const)("requires removal instead of hard deletion for %s generated work", async state => {
    const f = await changesFixture();
    if (state !== "active") await archive(f, state);
    expect(await deleteStep(f.people.partner, f.search.id, f.step.id)).toEqual({ ok: false, code: "generated_step_requires_removal" });
    expect(await requireStepAccess(f.people.buyer, f.search.id, f.step.id, "delete")).toEqual({ ok: false, code: "generated_step_requires_removal" });
    expect(await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id))).toHaveLength(1);
  });

  it("clears generated counting fields on a household date edit while retaining old derivation in correctly scoped history", async () => {
    const f = await changesFixture();
    const convention = { inputs: { "terms.privateCanary": { value: "PRIVATE-FACT-CANARY" } }, schemaVersion: 1 };
    await f.db.update(steps).set({ dueOn: "2026-11-07", countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention }).where(eq(steps.id, f.step.id));
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-12-01" })).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toMatchObject({ dueOn: "2026-12-01", countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    const event = (await f.db.select().from(planEvents)).find(row => row.stepId === f.step.id && row.event === "step.date_changed")!;
    expect(event.payload).toMatchObject({ contextKey: origin.contextKey, semanticKey: origin.semanticKey, oldDerivation: { countingConvention: convention }, newDerivation: { countingConvention: null } });
  });

  it.each([{ countsFromOn: "2026-11-02" }, { countsFromKey: "contract_effective" }, { periodDays: 5 }, { dayBasis: "calendar" }, { countingConvention: { inputs: {} } }])("rejects generated derivation bypass %j", async patch => {
    const f = await changesFixture();
    const before = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { dueOn: "2026-12-01", ...patch })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(steps).where(eq(steps.id, f.step.id))).toEqual(before);
  });

  it("preserves manual CORE derivation writes/deletion and omits raw convention inputs from professional DTOs", async () => {
    const f = await changesFixture();
    const manual = await createStep(f.people.buyer, f.search.id, { title: "Manual", reason: "Review", ownerRole: "agent", domain: "general" });
    if (!manual.ok) throw new Error(manual.code);
    const convention = { schemaVersion: 1, inputs: { "terms.privateCanary": { value: "PRIVATE-FACT-CANARY" } }, computedUtc: null };
    expect(await updateStep(f.people.buyer, f.search.id, manual.stepId, { dueOn: "2026-12-01", countsFromOn: "2026-11-26", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention })).toMatchObject({ ok: true });
    const household = await requireStepAccess(f.people.buyer, f.search.id, manual.stepId, "read");
    expect(household).toMatchObject({ ok: true, step: { countingConvention: convention } });
    const professional = await requireStepAccess(f.people.agent, f.search.id, manual.stepId, "read");
    expect(professional).toMatchObject({ ok: true, step: { countingConvention: { schemaVersion: 1, computedUtc: null } } });
    expect(JSON.stringify(professional)).not.toContain("PRIVATE-FACT-CANARY");
    expect(JSON.stringify(await readStepCompletion(f.people.agent, f.search.id, manual.stepId))).not.toContain("PRIVATE-FACT-CANARY");
    expect(await deleteStep(f.people.partner, f.search.id, manual.stepId)).toEqual({ ok: true });
  });
});
