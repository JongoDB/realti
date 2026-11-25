import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, steps } from "@/lib/db/schema";
import { withRenderContext } from "@/lib/deals/context";
import { readStepDateState } from "@/lib/plans/date-state";
import { resetApp } from "../helpers/db";
import { changesFixture } from "./changes-fixtures";

const empty = { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null };
describe("docs/specs/plan.md — date provenance uses original event attribution", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("does not infer manual provenance from a legacy due date, and resolves one original same-Plan manual event", async () => {
    const f = await changesFixture();
    const [step] = await f.db.update(steps).set({ dueOn: "2026-12-01", ...empty }).where(eq(steps.id, f.step.id)).returning();
    const read = () => withRenderContext(f.people.buyer, f.search.id, null, async (tx, ctx) => readStepDateState(tx, ctx, step));
    expect(await read()).toEqual({ kind: "legacy", on: "2026-12-01" });
    const [source] = await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.step.id, actorUserId: f.people.partner, actorRole: "partner", event: "step.date_changed", createdAt: new Date("2026-11-12T12:00:00Z"), payload: { contextKey: "household", semanticKey: "manual", fields: ["dueOn"], newDate: step.dueOn, newDerivation: empty } }).returning();
    expect(await read()).toEqual({ kind: "manual", on: step.dueOn, sourceEventId: source.id, setAt: source.createdAt.toISOString(), setByUserId: f.people.partner });
    expect(await withRenderContext(f.people.buyer, f.search.id, null, async (tx, ctx) => readStepDateState(tx, ctx, { ...step, sourceRuleVersion: "2" }))).toMatchObject({ kind: "manual", sourceEventId: source.id });
    const [replacement] = await f.db.insert(steps).values({ planId: f.plan.id, title: "Replacement", reason: "Carried manual date", domain: "general", ownerRole: "buyer", sourceKind: "manual", dueOn: step.dueOn }).returning();
    const [carry] = await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: replacement.id, actorUserId: f.people.buyer, actorRole: "buyer", event: "step.date_changed", payload: { contextKey: "household", semanticKey: "manual", fields: ["dueOn"], newDate: step.dueOn, newDerivation: empty, manualDateSourceEventId: source.id } }).returning();
    const carried = () => withRenderContext(f.people.buyer, f.search.id, null, async (tx, ctx) => readStepDateState(tx, ctx, replacement));
    expect(await carried()).toEqual({ kind: "manual", on: step.dueOn, sourceEventId: source.id, setAt: source.createdAt.toISOString(), setByUserId: f.people.partner });
    await f.db.update(planEvents).set({ payload: { ...carry.payload, manualDateSourceEventId: carry.id } }).where(eq(planEvents.id, carry.id));
    expect(await carried()).toEqual({ kind: "legacy", on: step.dueOn });
    await f.db.update(planEvents).set({ payload: { ...carry.payload, manualDateSourceEventId: "invalid" } }).where(eq(planEvents.id, carry.id));
    expect(await carried()).toEqual({ kind: "legacy", on: step.dueOn });
  });
});
