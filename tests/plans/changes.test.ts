import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { memberships, searches, documentGrants } from "@/lib/db/schema";
import { planCopy } from "@/lib/copy/plan";
import { readStepCompletion } from "@/lib/plans/completion";
import { readStepDateState } from "@/lib/plans/date-state";
import { proposePlan } from "@/lib/plans/proposals";
import { ruleContentHash } from "@/lib/state-rules/model";
import { createStep } from "@/lib/steps/commands";
import { planEvents, planStepOrigins, stepDocuments, steps } from "@/lib/db/schema";
import { createDocument, attachDocument, detachDocument } from "@/lib/documents/commands";
import { generatePlan } from "@/lib/plans/generation";
import { updateStep, transitionStep, deleteStep } from "@/lib/steps/commands";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { changesFixture, mutation } from "./changes-fixtures";

describe("docs/specs/plan.md", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("refresh preserves confirmed Steps and archives reject every mutation", async () => {
    const f = await changesFixture();
    const actor = f.people.buyer;
    expect(await updateStep(actor, f.search.id, f.step.id, { title: "Our confirmed wording", reason: "Our follow-up", ownerRole: "partner", assignedUserId: f.people.partner })).toMatchObject({ ok: true });
    // Historical accepted evidence includes its exact source binding.
    // Five calendar days after November 2 is November 7.
    const convention = { schemaVersion: 1, period: f.pack().rules[0].effect,
      inputs: { "events.contractEffective": { value: { on: "2026-11-02", at: null, zone: null }, provenance: "household_confirmed", asOf: "2026-11-12T12:00:00Z" } },
      propertyZone: "America/New_York", computedUtc: null, absoluteDate: null,
    };
    await f.db.update(steps).set({ dueOn: "2026-11-07", countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention }).where(eq(steps.id, f.step.id));
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    const source = { kind: f.step.sourceKind, url: f.step.sourceUrl, documentId: f.step.sourceDocumentId, ruleKey: f.step.sourceRuleKey, ruleVersion: f.step.sourceRuleVersion };
    await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.step.id, actorUserId: actor, actorRole: "buyer", event: "step.date_confirmed",
      payload: { contextKey: origin.contextKey, semanticKey: origin.semanticKey, sourceReferences: { old: source, new: source }, newDate: "2026-11-07", newDerivation: { countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention } },
    });
    expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", mutation())).toMatchObject({ ok: true });
    const doc = await createDocument(actor, f.search.id, { type: "buyer_agreement", title: "Our retained attachment" });
    expect(doc.ok).toBe(true);
    if (!doc.ok) throw new Error("Fixture document creation failed");
    expect(await attachDocument(actor, f.search.id, f.step.id, doc.documentId)).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    expect(await f.db.transaction(tx => readStepDateState(tx, { plan: f.plan }, before))).toMatchObject({ kind: "confirmed", on: "2026-11-07" });
    const attachments = await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id));
    const old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
    expect(await generatePlan(actor, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect(await f.db.transaction(tx => readStepDateState(tx, { plan: f.plan }, before))).toMatchObject({ kind: "confirmed", confirmedByUserId: actor });
    expect(await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id))).toEqual(attachments);
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === "PA.plan.review")).toHaveLength(1);

    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const readOnly = { ok: false, code: "step_read_only" };
    expect(await updateStep(actor, f.search.id, f.step.id, { title: "Attempted archive edit" })).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, {})).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, { ownerRole: "buyer", assignedUserId: actor })).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, { dueOn: "2026-12-01" })).toEqual(readOnly);
    for (const action of ["start", "complete", "reopen"] as const) expect(await transitionStep(actor, f.search.id, f.step.id, action, mutation())).toEqual(readOnly);
    expect(await attachDocument(actor, f.search.id, f.step.id, doc.documentId)).toEqual(readOnly);
    expect(await detachDocument(actor, f.search.id, f.step.id, doc.documentId)).toEqual(readOnly);
    expect(await deleteStep(actor, f.search.id, f.step.id)).toEqual({ ok: false, code: "generated_step_requires_removal" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect(await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id))).toEqual(attachments);
  });
});


// RLT-110 / 45b policy coverage follows the original required RED.
async function reviewApi() {
  const path = "../../lib/plans/review";
  const api = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(api.readPlanChanges, "household review reader is exported").toBeTypeOf("function");
  expect(api.reviewPlanChange, "review command is exported").toBeTypeOf("function");
  expect(api.removePlanStep, "generated removal command is exported").toBeTypeOf("function");
  return api as unknown as typeof import("../../lib/plans/review");
}
async function changedReviewFixture() {
  const f = await changesFixture();
  const old = f.pack();
  f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
  return f;
}

describe("docs/specs/plan.md — explicit review decisions", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("shows current and proposed fields without changing an existing Step", async () => {
    const f = await changedReviewFixture();
    const api = await reviewApi();
    const beforeSteps = await f.db.select().from(steps);
    const beforeOrigins = await f.db.select().from(planStepOrigins);
    const beforeEvents = await f.db.select().from(planEvents);
    const result = await api.readPlanChanges(f.people.partner, f.search.id);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    const change = result.changes.find(row => row.stepId === f.step.id);
    expect(change).toMatchObject({ old: { title: f.step.title }, proposed: { title: "Updated proposed wording" }, choices: ["keep", "replace"], expectedReviewHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(await f.db.select().from(steps)).toEqual(beforeSteps);
    expect(await f.db.select().from(planStepOrigins)).toEqual(beforeOrigins);
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
  });
});


async function changeFor(f: Awaited<ReturnType<typeof changesFixture>>) {
  const result = await (await reviewApi()).readPlanChanges(f.people.buyer, f.search.id);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.code);
  const change = result.changes.find(row => row.stepId === f.step.id);
  expect(change).toBeDefined();
  return change!;
}
function latestCandidate(f: Awaited<ReturnType<typeof changesFixture>>, key = "PA.plan.review") {
  const pack = f.pack();
  return proposePlan({ facts: f.plan.facts, home: f.home, packs: [pack], checks: pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" })), privateUse: true, now: new Date() }).candidates.find(row => row.semanticKey === key)!;
}
async function successorFixture(differentHash = false) {
  const f = await changesFixture(), old = f.pack();
  f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], ruleId: "PA.plan.successor", statement: "Successor wording", replacesRuleIds: ["PA.plan.review"] }] });
  const candidate = latestCandidate(f, "PA.plan.successor"), g = candidate.generatedFields;
  const created = await createStep(f.people.buyer, f.search.id, { title: g.title, reason: g.reason, ownerRole: g.ownerRole, domain: g.domain, sourceKind: g.source.kind, sourceUrl: g.source.url, sourceQuote: g.source.quote, sourceLocator: g.source.locator, sourceRuleKey: g.source.ruleId, sourceRuleVersion: g.source.ruleVersion });
  if (!created.ok) throw new Error(created.code);
  await f.db.insert(planStepOrigins).values({ stepId: created.stepId, planId: f.plan.id, contextKey: candidate.contextKey, semanticKey: candidate.semanticKey, originKind: candidate.originKind, originVersion: candidate.originVersion, phase: candidate.phase, inputHash: candidate.inputHash, generatedFields: { ...g, reviewHash: differentHash ? "a".repeat(64) : candidate.reviewHash }, dateProposal: candidate.dateProposal });
  return { ...f, successorStepId: created.stepId };
}

describe("docs/specs/plan.md — approved replacement and archive policy", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("Keep suppresses unchanged material review across dates, but changed evidence prompts again", async () => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "keep" })).toMatchObject({ ok: true, choice: "keep", successorStepId: null });
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(Date.now() + 86400000));
    let result = await api.readPlanChanges(f.people.buyer, f.search.id);
    expect(result.ok && result.changes.some(row => row.stepId === f.step.id)).toBe(false);
    const pack = f.pack(); f.setPack({ ...pack, rules: pack.rules.map(rule => rule.version === 2 ? { ...rule, reason: "New material evidence" } : rule) });
    result = await api.readPlanChanges(f.people.buyer, f.search.id);
    expect(result.ok && result.changes.some(row => row.stepId === f.step.id)).toBe(true);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(f.step);
  });

  it("replacement preserves household edits by default, adopts selected fields and always uses the new source bundle", async () => {
    const f = await changedReviewFixture(), api = await reviewApi();
    await updateStep(f.people.partner, f.search.id, f.step.id, { title: "Our title", reason: "Our reason", domain: "title", ownerRole: "partner", assignedUserId: f.people.partner });
    await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", { ...mutation(), note: "Kept history" });
    const document = await createDocument(f.people.buyer, f.search.id, { title: "Private attachment", type: "buyer_agreement" });
    if (!document.ok) throw new Error(document.code);
    await attachDocument(f.people.buyer, f.search.id, f.step.id, document.documentId);
    const [old] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const attachments = await f.db.select().from(stepDocuments), grants = await f.db.select().from(documentGrants);
    const change = await changeFor(f);
    const result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace", adoptFields: ["reason"] });
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    const [next] = await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!));
    const candidate = latestCandidate(f);
    expect(next).toMatchObject({ title: "Our title", reason: candidate.generatedFields.reason, ownerRole: "partner", assignedUserId: f.people.partner, domain: "title", status: "todo", completedAt: null, completedByUserId: null, dueOn: null, sourceKind: candidate.generatedFields.source.kind, sourceUrl: candidate.generatedFields.source.url, sourceQuote: candidate.generatedFields.source.quote, sourceLocator: candidate.generatedFields.source.locator, sourceRuleKey: candidate.generatedFields.source.ruleId, sourceRuleVersion: "2" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(old);
    expect(await f.db.select().from(stepDocuments)).toEqual(attachments);
    expect(await f.db.select().from(documentGrants)).toEqual(grants);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toMatchObject({ supersededAt: expect.any(Date), supersededByStepId: next.id });
  });

  it("drops an invalid implicit carried assignee with fixed notices", async () => {
    const f = await changesFixture(), api = await reviewApi();
    await updateStep(f.people.buyer, f.search.id, f.step.id, { assignedUserId: f.people.agent });
    const pack = f.pack(); f.setPack({ ...pack, release: 2, rules: [...pack.rules, { ...pack.rules[0], version: 2, askRole: "lender" }] });
    const change = await changeFor(f);
    const result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" });
    expect(result).toMatchObject({ ok: true, notices: [planCopy.assignmentNotCarried, planCopy.assignmentUnavailable] });
    if (!result.ok) throw new Error(result.code);
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!)))[0]).toMatchObject({ ownerRole: "lender", assignedUserId: null });
  });

  it("rejects an invalid explicit assignee without archiving or creating any work", async () => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f);
    const before = await f.db.select().from(planStepOrigins), rows = await f.db.select().from(steps);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace", assignedUserId: f.people.family })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(planStepOrigins)).toEqual(before); expect(await f.db.select().from(steps)).toEqual(rows);
  });

  it("carries a manual date with the original setter and as-of through a child reference event", async () => {
    const f = await changedReviewFixture(), api = await reviewApi();
    await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-12-01" });
    const source = (await f.db.select().from(planEvents)).find(row => row.stepId === f.step.id && row.event === "step.date_changed")!;
    const change = await changeFor(f), input = { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" as const };
    const result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    const [next] = await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!));
    expect(next).toMatchObject({ dueOn: "2026-12-01", countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
    const state = await f.db.transaction(tx => readStepDateState(tx, { plan: f.plan }, next));
    expect(state).toEqual({ kind: "manual", on: "2026-12-01", sourceEventId: source.id, setAt: source.createdAt.toISOString(), setByUserId: f.people.partner });
    const events = await f.db.select().from(planEvents), parent = events.find(row => row.mutationId === input.mutationId)!;
    const child = events.find(row => row.parentEventId === parent.id)!;
    expect(child).toMatchObject({ stepId: next.id, mutationId: null, event: "step.date_changed", payload: { manualDateSourceEventId: source.id } });
    expect(JSON.stringify(child.payload)).not.toContain(f.people.partner);
  });

  it("dropping a manual date leaves the successor awaiting fresh date confirmation", async () => {
    const f = await changedReviewFixture(), api = await reviewApi();
    await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2026-12-01" });
    const change = await changeFor(f), result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace", dropManualDate: true });
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!)))[0].dueOn).toBeNull();
  });

  it.each(["confirmed", "legacy"] as const)("never carries a %s rule-derived or unproven date", async kind => {
    const f = await changedReviewFixture(), api = await reviewApi();
    const candidate = latestCandidate(f), convention = candidate.dateProposal!.convention;
    await f.db.update(steps).set({ dueOn: "2026-11-07", countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention }).where(eq(steps.id, f.step.id));
    if (kind === "confirmed") await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.step.id, actorUserId: f.people.partner, actorRole: "partner", event: "step.date_confirmed", payload: { contextKey: candidate.contextKey, semanticKey: candidate.semanticKey, newDate: "2026-11-07", newDerivation: { countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention } } });
    const change = await changeFor(f), result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" });
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!)))[0]).toMatchObject({ dueOn: null, countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
  });

  it("reuses an identical existing successor without altering its completion, date or attachments", async () => {
    const f = await successorFixture(), api = await reviewApi();
    await updateStep(f.people.partner, f.search.id, f.successorStepId, { dueOn: "2026-12-01" });
    await transitionStep(f.people.partner, f.search.id, f.successorStepId, "complete", { ...mutation(), note: "Already done" });
    const doc = await createDocument(f.people.buyer, f.search.id, { title: "Successor attachment", type: "buyer_agreement" });
    if (!doc.ok) throw new Error(doc.code); await attachDocument(f.people.buyer, f.search.id, f.successorStepId, doc.documentId);
    const before = (await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)))[0], docs = await f.db.select().from(stepDocuments);
    const change = await changeFor(f), result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" });
    expect(result).toMatchObject({ ok: true, successorStepId: f.successorStepId });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)))[0]).toEqual(before); expect(await f.db.select().from(stepDocuments)).toEqual(docs);
  });

  it("rejects a different existing successor proposal hash atomically", async () => {
    const f = await successorFixture(true), api = await reviewApi(), change = await changeFor(f);
    const origins = await f.db.select().from(planStepOrigins), rows = await f.db.select().from(steps);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" })).toEqual({ ok: false, code: "stale_review" });
    expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(steps)).toEqual(rows);
  });

  it.each(["multiple_predecessors", "multiple_successors"] as const)("returns a %s review gap and never guesses a replacement", async code => {
    const f = await changesFixture(), api = await reviewApi(), pack = f.pack(), base = pack.rules[0];
    f.setPack({ ...pack, rules: [...pack.rules, { ...base, ruleId: "PA.successor.a", replacesRuleIds: code === "multiple_predecessors" ? [base.ruleId, "PA.unbuilt"] : [base.ruleId] }, ...(code === "multiple_successors" ? [{ ...base, ruleId: "PA.successor.b", replacesRuleIds: [base.ruleId] }] : [])] });
    const result = await api.readPlanChanges(f.people.buyer, f.search.id);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect(result.gaps).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
    expect(result.changes.some(row => row.stepId === f.step.id && row.choices.includes("replace"))).toBe(false);
    const before = await f.db.select().from(planStepOrigins);
    expect((await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: "a".repeat(64), choice: "replace" })).ok).toBe(false);
    expect(await f.db.select().from(planStepOrigins)).toEqual(before);
  });

  it("archives inapplicable work, then adopts changed work without restoring or editing the archived predecessor", async () => {
    const f = await changesFixture(), api = await reviewApi(), original = f.pack();
    const inapplicable = { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] } } satisfies typeof original.rules[number];
    f.setPack({ ...original, release: 2, rules: [...original.rules, inapplicable] });
    const change = await changeFor(f); expect(change.choices).toEqual(["keep", "earlier"]);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "earlier" })).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id)), origins = await f.db.select().from(planStepOrigins);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: "a".repeat(64), choice: "replace" })).toEqual({ ok: false, code: "step_read_only" });
    f.setPack({ ...original, release: 3, rules: [...original.rules, inapplicable, { ...original.rules[0], version: 3, statement: "New applicable work" }] });
    const read = await api.readPlanChanges(f.people.buyer, f.search.id);
    expect(read.ok).toBe(true); if (!read.ok) throw new Error(read.code);
    const proposal = read.proposals.find(row => row.contextKey === origins.find(row => row.stepId === f.step.id)!.contextKey && row.semanticKey === "PA.plan.review")!;
    expect(proposal).toBeDefined();
    expect(await api.adoptPlanProposal(f.people.buyer, f.search.id, { ...mutation(), contextKey: proposal.contextKey, semanticKey: proposal.semanticKey, expectedReviewHash: proposal.expectedReviewHash })).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(origins.find(row => row.stepId === f.step.id));
  });

  it("Remove from Plan leaves a cross-version tombstone and replays without writes", async () => {
    const f = await changedReviewFixture(), api = await reviewApi(), current = await readStepCompletion(f.people.buyer, f.search.id, f.step.id);
    if (!current.ok) throw new Error(current.code);
    const input = { ...mutation(), expectedVersion: current.view.version };
    const result = await api.removePlanStep(f.people.buyer, f.search.id, f.step.id, input); expect(result.ok).toBe(true);
    const events = await f.db.select().from(planEvents);
    expect(await api.removePlanStep(f.people.buyer, f.search.id, f.step.id, { ...input, expectedVersion: "stale" })).toEqual(result);
    expect(await f.db.select().from(planEvents)).toEqual(events);
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === "PA.plan.review")).toHaveLength(1);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0].dismissedAt).toBeInstanceOf(Date);
    const read = await api.readPlanChanges(f.people.buyer, f.search.id); expect(read.ok && [...read.changes, ...read.proposals].some(row => row.stepId === f.step.id)).toBe(false);
  });

  it("replays successful review after archive, but rejects a changed actor, choice or command", async () => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f), input = { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "keep" as const };
    const result = await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input); expect(result.ok).toBe(true);
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const events = await f.db.select().from(planEvents), origins = await f.db.select().from(planStepOrigins);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, expectedReviewHash: "stale" })).toEqual(result);
    expect(await api.reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, choice: "replace" })).toEqual({ ok: false, code: "validation" });
    expect(await api.removePlanStep(f.people.buyer, f.search.id, f.step.id, { mutationId: input.mutationId, expectedVersion: "stale" })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(planEvents)).toEqual(events); expect(await f.db.select().from(planStepOrigins)).toEqual(origins);
  });

  it.each(["revoked", "fenced"] as const)("current %s access denial precedes receipt replay", async mode => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f), input = { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "keep" as const };
    expect((await api.reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).ok).toBe(true);
    if (mode === "revoked") await f.db.update(memberships).set({ removedAt: new Date() }).where(and(eq(memberships.searchId, f.search.id), eq(memberships.userId, f.people.partner)));
    else await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    expect(await api.reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "not_found" });
  });

  it.each(["proposal", "step"] as const)("rejects a stale %s before writing review history", async mode => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f);
    if (mode === "step") await updateStep(f.people.partner, f.search.id, f.step.id, { title: "A later household edit" });
    else { const pack = f.pack(); f.setPack({ ...pack, rules: pack.rules.map(row => row.version === 2 ? { ...row, reason: "A later proposal" } : row) }); }
    const events = await f.db.select().from(planEvents), origins = await f.db.select().from(planStepOrigins);
    expect(await api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" })).toEqual({ ok: false, code: "stale_review" });
    expect(await f.db.select().from(planEvents)).toEqual(events); expect(await f.db.select().from(planStepOrigins)).toEqual(origins);
  });

  it("rolls back predecessor, successor, history and diagnostics when COMMIT fails", async () => {
    const f = await changedReviewFixture(), api = await reviewApi(), change = await changeFor(f);
    const origins = await f.db.select().from(planStepOrigins), rows = await f.db.select().from(steps), events = await f.db.select().from(planEvents);
    await f.db.execute(sql`create function review_fail_commit() returns trigger language plpgsql as $$ begin raise exception 'fixture commit failure'; end $$`);
    await f.db.execute(sql`create constraint trigger review_fail_commit after insert on plan_events deferrable initially deferred for each row execute function review_fail_commit()`);
    const logged = captureLogStreams();
    try {
      await expect(api.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: change.expectedReviewHash, choice: "replace" })).rejects.toThrow();
      expect(logged.stdout).not.toHaveBeenCalled();
      expect(logged.stderr).not.toHaveBeenCalled();
      expect(logged.lines()).toEqual([]);
    } finally { logged.restore(); await f.db.execute(sql`drop trigger review_fail_commit on plan_events`); await f.db.execute(sql`drop function review_fail_commit()`); }
    expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planEvents)).toEqual(events);
  });
});
