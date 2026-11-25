import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, planStepOrigins, searches, statePackReleases, steps } from "@/lib/db/schema";
import { hash } from "@/lib/plans/proposals";
import { readStepDateProposal, confirmStepDate, syncDateProposals } from "@/lib/plans/dates";
import { saveIntake } from "@/lib/plans/intake";
import { readGenerationInput } from "@/lib/plans/evidence";
import { withHouseholdContext, withRenderContext } from "@/lib/deals/context";
import { readStepDateState } from "@/lib/plans/date-state";
import { addressKey } from "@/lib/jurisdictions/model";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";
import { transitionStep, updateStep } from "@/lib/steps/commands";
import { readPlanChanges, reviewPlanChange } from "@/lib/plans/review";
import { generatePlan } from "@/lib/plans/generation";

type Fixture = Awaited<ReturnType<typeof changesFixture>>;
async function anchor(f: Fixture, on = "2026-11-02") {
  const pack = f.pack();
  await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
  expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on, at: null, zone: null } } })).toMatchObject({ ok: true });
}
async function prepared(f: Fixture) {
  const view = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
  expect(view.ok).toBe(true);
  if (!view.ok) throw new Error("Date preparation failed");
  return view;
}
const options = (view: Awaited<ReturnType<typeof prepared>>) => ({ ...mutation(), expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash! });

describe("docs/specs/plan.md — exact-pin date confirmation", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("reads unresolved proposals without writes and confirms all six fields atomically with actor-only event attribution", async () => {
    const f = await changesFixture();
    const before = await f.db.select().from(planEvents);
    expect(await prepared(f)).toMatchObject({ eligible: true, proposal: { on: null }, missing: ["events.contractEffective"] });
    expect(await f.db.select().from(planEvents)).toEqual(before);
    expect(await readStepDateProposal(f.people.agent, f.search.id, f.step.id)).toEqual({ ok: false, code: "forbidden" });
    await anchor(f);
    const view = await prepared(f);
    expect(view.proposal).toMatchObject({ on: "2026-11-07", ruleVersion: "1" });
    const input = options(view);
    const result = await confirmStepDate(f.people.partner, f.search.id, f.step.id, input);
    expect(result).toMatchObject({ ok: true, stepId: f.step.id, on: "2026-11-07", confirmedAt: expect.any(String) });
    const [step] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(step).toMatchObject({ dueOn: "2026-11-07", countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: { computedUtc: null } });
    const events = (await f.db.select().from(planEvents)).filter(event => event.event === "step.date_confirmed");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorUserId: f.people.partner, payload: { command: "confirm_date", dateResult: result } });
    expect(JSON.stringify(events[0].payload)).not.toContain(f.people.partner);
    expect(await withRenderContext(f.people.buyer, f.search.id, null, (tx, ctx) => readStepDateState(tx, ctx, step))).toMatchObject({ kind: "confirmed", confirmedByUserId: f.people.partner });
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, input)).toEqual(result);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
  });
  it("returns changed proposal for fresh confirmation instead of writing a stale date", async () => {
    const f = await changesFixture(); await anchor(f);
    const old = await prepared(f);
    await anchor(f, "2026-11-03");
    const result = await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(old));
    expect(result).toMatchObject({ ok: false, code: "stale_proposal", proposal: { on: "2026-11-08" } });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBeNull();
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true, on: "2026-11-08" });
  });
  it("does not open date review or reconfirm when the household saves the same confirmed anchor again", async () => {
    const f = await changesFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T15:00:00Z"));
    await anchor(f);
    const result = await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)));
    expect(result).toMatchObject({ ok: true, on: "2026-11-07" });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const [accepted] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    const history = await f.db.select().from(planEvents).where(eq(planEvents.stepId, f.step.id));
    vi.setSystemTime(new Date("2026-11-25T16:00:00Z"));
    await anchor(f);
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error("Repeated anchor review failed");
    expect(review.changes.some(change => change.stepId === f.step.id)).toBe(false);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toEqual(result);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(accepted);
    expect(await f.db.select().from(planEvents).where(eq(planEvents.stepId, f.step.id))).toEqual(history);
  });
  it("does not rewrite origins or emit an event when a public Refresh crosses property midnight with unchanged evidence", async () => {
    const f = await changesFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T04:59:59Z"));
    await anchor(f);
    const before = { origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents), steps: await f.db.select().from(steps) };
    vi.setSystemTime(new Date("2026-11-25T05:00:01Z"));
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect({ origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents), steps: await f.db.select().from(steps) }).toEqual(before);
  });
  it("confirms a proposal prepared before property midnight when its actual evidence remains unchanged", async () => {
    const f = await changesFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T04:59:59Z"));
    await anchor(f);
    const input = options(await prepared(f));
    vi.setSystemTime(new Date("2026-11-25T05:00:01Z"));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toMatchObject({ ok: true, on: "2026-11-07" });
  });
  it("still requires replacement when property midnight selects a different rule pin", async () => {
    const f = await changesFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T04:59:59Z"));
    const old = f.pack();
    f.setPack({ ...old, rules: [...old.rules, { ...old.rules[0], version: 2, effectiveFrom: "2026-11-25" }] });
    await anchor(f);
    const original = await prepared(f);
    vi.setSystemTime(new Date("2026-11-25T05:00:01Z"));
    const current = await prepared(f);
    expect(current.expectedProposalHash).not.toBe(original.expectedProposalHash);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(current))).toEqual({ ok: false, code: "date_review_required" });
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error("Changed-pin midnight review failed");
    expect(review.changes.find(change => change.stepId === f.step.id)).toMatchObject({ choices: ["keep", "replace"], proposed: { source: { ruleVersion: "2" } } });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toMatchObject({ sourceRuleVersion: "1", dueOn: null });
  });
  it("rejects a pre-midnight confirmation when the exact pinned rule has expired at property midnight", async () => {
    const f = await changesFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T04:59:59Z"));
    const old = f.pack();
    f.setPack({ ...old, rules: [{ ...old.rules[0], effectiveTo: "2026-11-25" }] });
    await anchor(f);
    const input = options(await prepared(f));
    const before = { steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) };
    vi.setSystemTime(new Date("2026-11-25T05:00:01Z"));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "date_ineligible" });
    expect({ steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) }).toEqual(before);
  });
  it("binds confirmation to the exact source pin so a later source edit cannot inherit its confirmed label", async () => {
    const f = await changesFixture(); await anchor(f);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true });
    const [confirmed] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(await withRenderContext(f.people.buyer, f.search.id, null, (tx, ctx) => readStepDateState(tx, ctx, confirmed))).toMatchObject({ kind: "confirmed" });
    const [changed] = await f.db.update(steps).set({ sourceRuleVersion: "2" }).where(eq(steps.id, f.step.id)).returning();
    expect(await withRenderContext(f.people.buyer, f.search.id, null, (tx, ctx) => readStepDateState(tx, ctx, changed))).toEqual({ kind: "legacy", on: "2026-11-07" });
  });
  it("keeps exact v1 when v2 exists, and rejects currently stale evidence and forged calculation inputs", async () => {
    const f = await changesFixture(); await anchor(f);
    const old = f.pack(); f.setPack({ ...old, rules: [...old.rules, { ...old.rules[0], version: 2, effect: { ...old.rules[0].effect, kind: "period", offset: { days: 10, direction: "after" } } as typeof old.rules[0]["effect"] }] });
    const view = await prepared(f);
    expect(view.proposal).toMatchObject({ on: "2026-11-07", ruleVersion: "1" });
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...options(view), on: "2026-11-12" })).toEqual({ ok: false, code: "validation" });
    f.setPack({ ...f.pack(), rules: f.pack().rules.map(row => row.version === 1 ? { ...row, status: "needs-re-check" } : row) });
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(view))).toEqual({ ok: false, code: "date_ineligible" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBeNull();
  });
  it("sync updates only unconfirmed proposals, freezes accepted evidence and does not rewrite equal rows", async () => {
    const f = await changesFixture(); await anchor(f);
    const sync = () => withHouseholdContext(f.people.buyer, f.search.id, async (tx, ctx) => syncDateProposals(tx, ctx, await readGenerationInput(tx, ctx), await tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, ctx.plan.id))));
    await sync();
    const [original] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(original.dateProposal).toMatchObject({ on: "2026-11-07" });
    expect(await sync()).toBe(0);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(original);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true });
    const [accepted] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    await anchor(f, "2026-11-04"); await sync();
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(accepted);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBe("2026-11-07");
    expect(accepted.generatedFields).toEqual(original.generatedFields);
  });
  it("explicitly reconfirms an anchor-only date on the completed Step while preserving edits, assignment and history", async () => {
    const f = await changesFixture(); await anchor(f);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true, on: "2026-11-07" });
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { title: "Our retained title", reason: "Our retained note", ownerRole: "partner", assignedUserId: f.people.partner })).toMatchObject({ ok: true });
    expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", mutation())).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const history = await f.db.select().from(planEvents).where(eq(planEvents.stepId, f.step.id));
    const stale = options(await prepared(f));
    await anchor(f, "2026-11-03");
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, stale)).toMatchObject({ ok: false, code: "stale_proposal", proposal: { on: "2026-11-08" } });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    const input = options(await prepared(f));
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, input)).toMatchObject({ ok: true, stepId: f.step.id, on: "2026-11-08" });
    const [after] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(after).toEqual({ ...before, dueOn: "2026-11-08", countsFromOn: "2026-11-03", countingConvention: expect.objectContaining({ inputs: expect.objectContaining({ "events.contractEffective": expect.objectContaining({ value: { on: "2026-11-03", at: null, zone: null } }) }) }), updatedAt: expect.any(Date) });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    const events = await f.db.select().from(planEvents).where(eq(planEvents.stepId, f.step.id));
    expect(events).toEqual(expect.arrayContaining(history));
    const confirmation = events.find(event => event.mutationId === input.mutationId)!;
    expect(confirmation).toMatchObject({ event: "step.date_confirmed", actorUserId: f.people.partner, payload: { oldDate: "2026-11-07", newDate: "2026-11-08", oldDerivation: { countsFromOn: "2026-11-02" }, newDerivation: { countsFromOn: "2026-11-03" } } });
    expect((await f.db.select().from(steps)).filter(step => step.sourceRuleKey === f.step.sourceRuleKey)).toHaveLength(1);
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
  });
  it("requires Replace for a changed rule pin even after Keep and never treats the old matching date as a no-op confirmation", async () => {
    const f = await changesFixture(); await anchor(f);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true });
    const old = f.pack();
    f.setPack({ ...old, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated reviewed title" }] });
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error("Review preparation failed");
    const change = review.changes.find(change => change.stepId === f.step.id)!;
    expect(change).toBeDefined();
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "keep" })).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toEqual({ ok: false, code: "date_review_required" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
  });
  it("offers a usable replacement after a real CORE source edit makes the confirmed date legacy", async () => {
    const f = await changesFixture(); await anchor(f);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true });
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { sourceUrl: "https://example.com/changed-source" })).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(await withRenderContext(f.people.buyer, f.search.id, null, (tx, ctx) => readStepDateState(tx, ctx, before))).toMatchObject({ kind: "legacy" });
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toEqual({ ok: false, code: "date_review_required" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error("Source review preparation failed");
    const change = review.changes.find(change => change.stepId === f.step.id);
    expect(change).toBeDefined();
    if (!change) throw new Error("Source replacement is unavailable");
    expect(change).toMatchObject({ choices: ["keep", "replace"], old: { source: { url: "https://example.com/changed-source" } }, proposed: { source: { url: f.step.sourceUrl } } });
    const replaced = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" });
    expect(replaced).toMatchObject({ ok: true, successorStepId: expect.any(String) });
    if (!replaced.ok || !replaced.successorStepId) throw new Error("Source replacement failed");
    const [next] = await f.db.select().from(steps).where(eq(steps.id, replaced.successorStepId));
    expect(next.id).not.toBe(f.step.id);
    expect(next).toMatchObject({ status: "todo", sourceKind: f.step.sourceKind, sourceRuleKey: f.step.sourceRuleKey, sourceRuleVersion: f.step.sourceRuleVersion,
      sourceUrl: f.step.sourceUrl, sourceQuote: f.step.sourceQuote, sourceLocator: f.step.sourceLocator,
      dueOn: null, countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null,
    });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    const successor = { ...f, step: next };
    expect(await confirmStepDate(f.people.buyer, f.search.id, next.id, options(await prepared(successor)))).toMatchObject({ ok: true, stepId: next.id, on: "2026-11-07" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
  });
  it("enforces the deletion fence before date receipt replay, new confirmation and reads with feature flags disabled", async () => {
    const f = await changesFixture(); await anchor(f);
    const input = options(await prepared(f));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toMatchObject({ ok: true });
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    const before = { steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) };
    const denied = { ok: false, code: "not_found" };
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toEqual(denied);
    expect(await readStepDateProposal(f.people.buyer, f.search.id, f.step.id)).toEqual(denied);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...input, ...mutation() })).toEqual(denied);
    expect({ steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) }).toEqual(before);
  });
  it("offers previously kept evidence B again after an explicit confirmation of C replaces accepted evidence A", async () => {
    const f = await changesFixture(); await anchor(f);
    const firstView = await prepared(f), firstInput = options(firstView);
    const stampA = new Date(firstView.proposal!.convention.inputs["events.contractEffective"].asOf).getTime();
    const firstResult = await confirmStepDate(f.people.buyer, f.search.id, f.step.id, firstInput);
    expect(firstResult).toMatchObject({ ok: true, on: "2026-11-07" });
    const stampB = Date.now() + 1000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(stampB);
    await anchor(f, "2026-11-03");
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true);
    if (!review.ok) throw new Error("Date review preparation failed");
    const b = review.changes.find(change => change.stepId === f.step.id)!;
    expect(b.choices).toEqual(["confirm_date", "keep_date"]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: b.expectedReviewHash, choice: "keep_date" })).toMatchObject({ ok: true });
    const [kept] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(kept.reviewedProposalHash).toMatch(/^[a-f0-9]{64}$/);
    const receiptSnapshot = { origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) };
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, firstInput)).toEqual(firstResult);
    expect({ origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) }).toEqual(receiptSnapshot);
    vi.setSystemTime(stampA);
    await anchor(f);
    const noOpSnapshot = { steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) };
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toEqual(firstResult);
    expect({ steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) }).toEqual(noOpSnapshot);
    vi.setSystemTime(stampB + 1000);
    await anchor(f, "2026-11-04");
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: true, on: "2026-11-09" });
    const [acceptedC] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    // Repeat the exact B evidence envelope, including its as-of timestamp, so
    // incidental clock changes cannot hide stale review-hash suppression.
    vi.setSystemTime(stampB);
    await anchor(f, "2026-11-03");
    const again = await readPlanChanges(f.people.buyer, f.search.id);
    expect(again.ok).toBe(true);
    if (!again.ok) throw new Error("Repeated date review preparation failed");
    expect(again.changes.find(change => change.stepId === f.step.id)).toMatchObject({ causes: ["date_changed"], choices: ["confirm_date", "keep_date"], proposed: { date: { on: "2026-11-08" } } });
    expect(acceptedC.reviewedProposalHash).toBeNull();
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBe("2026-11-09");
  });
  it("rejects unresolved dates, revoked permission, stale Step edits, and reused non-date mutation IDs", async () => {
    const f = await changesFixture();
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, options(await prepared(f)))).toMatchObject({ ok: false, code: "date_unresolved" });
    await anchor(f); const view = await prepared(f), input = options(view);
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "date_ineligible" });
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
    await f.db.update(steps).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(steps.id, f.step.id));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "stale_step" });
    const [event] = await f.db.select().from(planEvents).where(eq(planEvents.event, "plan.facts_saved"));
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...options(await prepared(f)), mutationId: event.mutationId })).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBeNull();
  });
  it("reports successful origin changes through the optional callback and leaves no-op metadata empty", async () => {
    const f = await changesFixture(); await anchor(f);
    await f.db.update(planStepOrigins).set({ dateProposal: null }).where(eq(planStepOrigins.stepId, f.step.id));
    const changes: { stepId: string; semanticKey: string; inputHash: string; version: number }[] = [];
    const sync = () => withHouseholdContext(f.people.buyer, f.search.id, async (tx, ctx) => syncDateProposals(tx, ctx,
      await readGenerationInput(tx, ctx), await tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, ctx.plan.id)),
      change => { changes.push(change); },
    ));
    expect(await sync()).toBe(1);
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(changes).toEqual([{ stepId: f.step.id, semanticKey: origin.semanticKey, inputHash: origin.dateProposal!.inputHash, version: 1 }]);
    changes.length = 0;
    expect(await sync()).toBe(0);
    expect(changes).toEqual([]);
  });
  it.each(["manual", "legacy"] as const)("refreshes the unconfirmed origin proposal while preserving a %s Step date", async kind => {
    const f = await changesFixture(); await anchor(f);
    const sync = () => withHouseholdContext(f.people.buyer, f.search.id, async (tx, ctx) => syncDateProposals(tx, ctx, await readGenerationInput(tx, ctx), await tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, ctx.plan.id))));
    await sync();
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(origin.dateProposal).toMatchObject({ on: "2026-11-07" });
    const derivation = { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null };
    const [before] = await f.db.update(steps).set({ dueOn: "2026-12-15", ...derivation }).where(eq(steps.id, f.step.id)).returning();
    if (kind === "manual") await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.step.id, actorUserId: f.people.partner, actorRole: "partner", event: "step.date_changed", payload: { contextKey: origin.contextKey, semanticKey: origin.semanticKey, fields: ["dueOn"], newDate: before.dueOn, newDerivation: derivation } });
    expect(await withRenderContext(f.people.buyer, f.search.id, null, (tx, ctx) => readStepDateState(tx, ctx, before))).toMatchObject({ kind });
    await anchor(f, "2026-11-03");
    // The helper contract is independent of whether the public generation hook
    // has already refreshed this row during the intake command above.
    await f.db.update(planStepOrigins).set({ dateProposal: origin.dateProposal }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await sync()).toBe(1);
    const [after] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(after.dateProposal).toMatchObject({ on: "2026-11-08" });
    expect(after.generatedFields).toEqual(origin.generatedFields);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
  });
});
