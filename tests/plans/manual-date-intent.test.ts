import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, statePackReleases, steps } from "@/lib/db/schema";
import { updateStep } from "@/lib/steps/commands";
import { confirmStepDate, readStepDateProposal } from "@/lib/plans/dates";
import { readStepDateState } from "@/lib/plans/date-state";
import { saveIntake } from "@/lib/plans/intake";
import { readPlanChanges, reviewPlanChange } from "@/lib/plans/review";
import { addressKey } from "@/lib/jurisdictions/model";
import { hash } from "@/lib/plans/proposals";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

type Fixture = Awaited<ReturnType<typeof changesFixture>>;
async function confirmedFixture() {
  const f = await changesFixture(), pack = f.pack();
  await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
  expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
  const view = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
  if (!view.ok || !view.expectedProposalHash) throw new Error("Date preparation failed");
  expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash })).toMatchObject({ ok: true, on: "2026-11-07" });
  return f;
}
async function currentStep(f: Fixture, stepId = f.step.id) {
  return (await f.db.select().from(steps).where(eq(steps.id, stepId)))[0];
}
async function dateState(f: Fixture, stepId = f.step.id) {
  const step = await currentStep(f, stepId);
  return f.db.transaction(tx => readStepDateState(tx, { plan: f.plan }, step));
}
async function manualEvent(f: Fixture) {
  const event = (await f.db.select().from(planEvents)).find(row => row.stepId === f.step.id && row.event === "step.date_changed");
  expect(event).toBeDefined();
  return event!;
}

describe("docs/specs/plan.md — explicit household date intent", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("retains the original manual setter and as-of through replacement after a same-date confirmed override", async () => {
    const f = await confirmedFixture();
    expect(await dateState(f)).toMatchObject({ kind: "confirmed", confirmedByUserId: f.people.buyer });
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-11-07" })).toMatchObject({ ok: true });
    const source = await manualEvent(f), old = await currentStep(f);
    const expected = { kind: "manual", on: "2026-11-07", sourceEventId: source.id, setAt: source.createdAt.toISOString(), setByUserId: f.people.partner };
    expect(await dateState(f)).toEqual(expected);
    expect(source.payload).toMatchObject({ manualDateIntent: true, oldDate: "2026-11-07", newDate: "2026-11-07" });
    expect(source.payload.fields).not.toContain("dueOn"); // The civil date did not change.
    expect(old).toMatchObject({ countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
    const pack = f.pack();
    f.setPack({ ...pack, release: 2, rules: [...pack.rules, { ...pack.rules[0], version: 2, statement: "Replacement guidance", reason: "Updated evidence" }] });
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === f.step.id)!;
    expect(change.choices).toContain("replace");
    const input = { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" as const };
    const replaced = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input);
    expect(replaced).toMatchObject({ ok: true });
    if (!replaced.ok || !replaced.successorStepId) throw new Error("Replacement failed");
    expect(await currentStep(f, replaced.successorStepId)).toMatchObject({ dueOn: "2026-11-07", sourceRuleVersion: "2", countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
    expect(await dateState(f, replaced.successorStepId)).toEqual(expected);
    expect(await currentStep(f)).toEqual(old);
    const events = await f.db.select().from(planEvents), parent = events.find(row => row.mutationId === input.mutationId)!;
    expect(events.find(row => row.parentEventId === parent.id && row.event === "step.date_changed"))
      .toMatchObject({ stepId: replaced.successorStepId, actorUserId: f.people.buyer, payload: { manualDateSourceEventId: source.id } });
  });

  it("records manual intent only on an actual date event and preserves no-op repeat behavior", async () => {
    const f = await confirmedFixture();
    await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-11-07" });
    expect((await manualEvent(f)).payload).toMatchObject({ manualDateIntent: true });
    const before = await currentStep(f), events = await f.db.select().from(planEvents);
    const log = vi.spyOn(console, "log");
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-11-07" })).toMatchObject({ ok: true });
    expect(await currentStep(f)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual(events);
    expect(log).not.toHaveBeenCalled();
  });

  it("does not infer manual date intent from clearing derivation without an explicit dueOn", async () => {
    const f = await confirmedFixture();
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null })).toMatchObject({ ok: true });
    const event = await manualEvent(f);
    expect(event.payload).not.toHaveProperty("manualDateIntent");
    expect(event.payload.fields).not.toContain("dueOn");
    expect(await dateState(f)).toEqual({ kind: "legacy", on: "2026-11-07" });
  });
});
