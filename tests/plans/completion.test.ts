import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, steps } from "../../lib/db/schema";
import { createStep, transitionStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — completion and collaboration (RLT-46)", () => {
  beforeEach(resetApp);
  it("partner completes professional work with a note and actual actor", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, {
      title: "Discuss pre-approval", reason: "Confirm next steps with the lender", ownerRole: "lender", domain: "financing",
    });
    if (!created.ok) throw new Error(created.code);
    const result = await transitionStep(f.people.partner, f.search.id, created.stepId, "complete", {
      mutationId: crypto.randomUUID(), note: "  Discussed the paperwork with our lender.  ",
    });
    expect(result).toMatchObject({ ok: true, step: { status: "done", ownerRole: "lender", assignedUserId: null, completedByUserId: f.people.partner } });
    const [step] = await f.db.select().from(steps).where(eq(steps.id, created.stepId));
    const [event] = await f.db.select().from(planEvents);
    expect(event).toMatchObject({ stepId: step.id, actorUserId: f.people.partner, actorRole: "partner", event: "step.completed",
      createdAt: step.completedAt, payload: { note: "Discussed the paperwork with our lender.", status: "done", contextKey: `manual:${step.id}`, semanticKey: `manual:${step.id}` } });
  });
});

describe("docs/specs/plan.md — completion command guards", () => {
  beforeEach(resetApp);
  async function fixture(ownerRole = "lender") {
    const f = await commandFixture();
    const result = await createStep(f.people.buyer, f.search.id, { title: "Confirm work", reason: "Ask the owner", ownerRole, domain: "general" });
    if (!result.ok) throw new Error(result.code);
    return { ...f, stepId: result.stepId };
  }
  it("requires a trimmed 1–1000 character note only for household completion of professional work", async () => {
    const f = await fixture();
    for (const note of [undefined, "", "  ", "x".repeat(1001)]) {
      expect(await transitionStep(f.people.partner, f.search.id, f.stepId, "complete", { mutationId: crypto.randomUUID(), note })).toEqual({ ok: false, code: "validation" });
    }
    expect(await f.db.select().from(planEvents)).toHaveLength(0);
    const own = await createStep(f.people.buyer, f.search.id, { title: "Our work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!own.ok) throw new Error(own.code);
    expect(await transitionStep(f.people.partner, f.search.id, own.stepId, "complete")).toMatchObject({ ok: true });
  });
  it("retries preserve the recorded result before stale checks and reopen retains history", async () => {
    const f = await fixture();
    const options = { mutationId: crypto.randomUUID(), note: "Reviewed together" };
    const first = await transitionStep(f.people.partner, f.search.id, f.stepId, "complete", options);
    expect(first.ok).toBe(true);
    expect(await transitionStep(f.people.partner, f.search.id, f.stepId, "complete", { ...options, expectedVersion: "stale" })).toEqual(first);
    expect(await transitionStep(f.people.buyer, f.search.id, f.stepId, "complete", options)).toEqual({ ok: false, code: "validation" });
    expect(await transitionStep(f.people.buyer, f.search.id, f.stepId, "complete", { mutationId: crypto.randomUUID(), note: "Again" })).toEqual({ ok: false, code: "illegal_transition" });
    expect(await transitionStep(f.people.buyer, f.search.id, f.stepId, "reopen")).toMatchObject({ ok: true, step: { completedAt: null, completedByUserId: null, completedActorErased: false } });
    expect((await f.db.select().from(planEvents)).map(e => e.event)).toEqual(["step.completed", "step.reopened"]);
    expect(await transitionStep(f.people.partner, f.search.id, f.stepId, "start", { expectedVersion: "stale" })).toEqual({ ok: false, code: "stale_step" });
  });
  it("family, removed and wrong-scope callers receive no history or completion payload", async () => {
    const f = await fixture();
    expect(await transitionStep(f.people.family, f.search.id, f.stepId, "complete", { note: "Done" })).toEqual({ ok: false, code: "not_found" });
    expect(await transitionStep(f.people.partner, crypto.randomUUID(), f.stepId, "complete", { note: "Done" })).toEqual({ ok: false, code: "not_found" });
  });
});

describe("docs/specs/plan.md — command history and current access", () => {
  beforeEach(resetApp);
  it("records edits, assignments, dates, start and reset atomically without private source text", async () => {
    const { updateStep } = await import("../../lib/steps/commands");
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Ask", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    await updateStep(f.people.partner, f.search.id, created.stepId, { title: "Edited", ownerRole: "partner", assignedUserId: f.people.partner, dueOn: "2027-01-01", sourceUrl: "https://example.com", sourceQuote: "PRIVATE SOURCE TEXT" });
    await transitionStep(f.people.partner, f.search.id, created.stepId, "start");
    const reset = { mutationId: crypto.randomUUID() };
    const first = await transitionStep(f.people.partner, f.search.id, created.stepId, "reopen", reset);
    expect(await transitionStep(f.people.partner, f.search.id, created.stepId, "reopen", reset)).toEqual(first);
    const events = await f.db.select().from(planEvents);
    expect(events.map(e => e.event)).toEqual(["step.edited", "step.assignment_changed", "step.date_changed", "step.started", "step.reset"]);
    expect(events[1].parentEventId).toBe(events[0].id);
    expect(events[2].parentEventId).toBe(events[0].id);
    expect(JSON.stringify(events)).not.toContain("PRIVATE SOURCE TEXT");
  });
  it("only shows step-scoped history to a later professional while their assignment permits it", async () => {
    const { createDeal, enrollFromVerifiedInvite, removeParticipant } = await import("../../lib/deals/commands");
    const { updateStep } = await import("../../lib/steps/commands");
    const { readStepCompletion } = await import("../../lib/plans/completion");
    const f = await commandFixture();
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const created = await createStep(f.people.buyer, f.search.id, { title: "Inspection", reason: "Discuss findings", ownerRole: "inspector", domain: "inspection", dealId: deal.dealId });
    if (!created.ok) throw new Error(created.code);
    await transitionStep(f.people.partner, f.search.id, created.stepId, "complete", { note: "Discussed the inspection" });
    expect(await readStepCompletion(f.people.inspector, f.search.id, created.stepId)).toEqual({ ok: false, code: "not_found" });
    const participant = await enrollFromVerifiedInvite(f.people.inspector, f.search.id, { dealId: deal.dealId, role: "inspector", invitedByUserId: f.people.buyer });
    if (!participant.ok) throw new Error(participant.code);
    await updateStep(f.people.buyer, f.search.id, created.stepId, { assignedUserId: f.people.inspector });
    const history = await readStepCompletion(f.people.inspector, f.search.id, created.stepId);
    expect(history).toMatchObject({ ok: true, view: { history: [{ event: "step.completed", actorRole: "partner", note: "Discussed the inspection" }, { event: "step.assignment_changed" }] } });
    if (!history.ok) throw new Error(history.code);
    const serialized = JSON.stringify(history.view.history);
    for (const id of [f.people.partner, f.people.inspector, created.stepId, deal.dealId]) expect(serialized).not.toContain(id);
    await removeParticipant(f.people.buyer, f.search.id, participant.participantId);
    expect(await readStepCompletion(f.people.inspector, f.search.id, created.stepId)).toEqual({ ok: false, code: "not_found" });
    expect(await readStepCompletion(null, f.search.id, created.stepId)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await readStepCompletion(f.people.family, f.search.id, created.stepId)).toEqual({ ok: false, code: "not_found" });
  });
});

describe("docs/specs/plan.md — atomic completion and role boundaries", () => {
  beforeEach(resetApp);
  it("rolls back completion if its history insert fails", async () => {
    const { sql } = await import("drizzle-orm");
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    await f.db.execute(sql`create function rlt46_fail_event() returns trigger language plpgsql as $$ begin raise exception 'fixture event failure'; end $$`);
    await f.db.execute(sql`create trigger rlt46_fail_event before insert on plan_events for each row execute function rlt46_fail_event()`);
    try {
      await expect(transitionStep(f.people.partner, f.search.id, created.stepId, "complete")).rejects.toThrow();
      expect((await f.db.select().from(steps))[0]).toMatchObject({ status: "todo", completedAt: null, completedByUserId: null });
    } finally {
      await f.db.execute(sql`drop trigger rlt46_fail_event on plan_events`);
      await f.db.execute(sql`drop function rlt46_fail_event()`);
    }
  });
  it("lender financing visibility is not completion authority; own assigned work needs no household report", async () => {
    const { createDeal, enrollFromVerifiedInvite } = await import("../../lib/deals/commands");
    const { updateStep } = await import("../../lib/steps/commands");
    const { readStepCompletion } = await import("../../lib/plans/completion");
    const f = await commandFixture();
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    await enrollFromVerifiedInvite(f.people.lender, f.search.id, { dealId: deal.dealId, role: "lender", invitedByUserId: f.people.buyer });
    const step = await createStep(f.people.partner, f.search.id, { title: "Financing", reason: "Review", ownerRole: "lender", domain: "financing", dealId: deal.dealId });
    if (!step.ok) throw new Error(step.code);
    expect(await readStepCompletion(f.people.lender, f.search.id, step.stepId)).toMatchObject({ ok: true, view: { canChange: false } });
    expect(await transitionStep(f.people.lender, f.search.id, step.stepId, "complete")).toEqual({ ok: false, code: "forbidden" });
    await updateStep(f.people.buyer, f.search.id, step.stepId, { assignedUserId: f.people.lender });
    expect(await transitionStep(f.people.lender, f.search.id, step.stepId, "complete")).toMatchObject({ ok: true, step: { completedBy: { role: "lender" } } });
  });
});

describe("docs/specs/plan.md — event retry identity", () => {
  beforeEach(resetApp);
  it("rejects reuse of a mutation across Steps or actions", async () => {
    const f = await commandFixture();
    const content = { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" };
    const a = await createStep(f.people.buyer, f.search.id, content);
    const b = await createStep(f.people.buyer, f.search.id, content);
    if (!a.ok || !b.ok) throw new Error("fixture failed");
    const mutationId = crypto.randomUUID();
    expect(await transitionStep(f.people.partner, f.search.id, a.stepId, "start", { mutationId })).toMatchObject({ ok: true });
    expect(await transitionStep(f.people.partner, f.search.id, b.stepId, "start", { mutationId })).toEqual({ ok: false, code: "validation" });
    expect(await transitionStep(f.people.partner, f.search.id, a.stepId, "complete", { mutationId })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(planEvents)).toHaveLength(1);
  });
});

describe("docs/specs/plan.md — durable command receipts", () => {
  beforeEach(resetApp);
  it("a no-op edit retry cannot undo a later edit", async () => {
    const { updateStep } = await import("../../lib/steps/commands");
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "A", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const { readStepCompletion } = await import("../../lib/plans/completion");
    const read = await readStepCompletion(f.people.partner, f.search.id, created.stepId);
    if (!read.ok) throw new Error(read.code);
    const options = { mutationId: crypto.randomUUID(), expectedVersion: read.view.version };
    expect(await updateStep(f.people.partner, f.search.id, created.stepId, { title: "A" }, options)).toMatchObject({ ok: true });
    expect(await f.db.select().from(planEvents)).toHaveLength(0);
    await updateStep(f.people.buyer, f.search.id, created.stepId, { title: "B" });
    expect(await updateStep(f.people.partner, f.search.id, created.stepId, { title: "A" }, options)).toEqual({ ok: false, code: "stale_step" });
    expect((await f.db.select().from(steps))[0].title).toBe("B");
  });
  it("a reopen retry remains the original command after a later start", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "A", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    await transitionStep(f.people.partner, f.search.id, created.stepId, "complete");
    const options = { mutationId: crypto.randomUUID() };
    expect(await transitionStep(f.people.partner, f.search.id, created.stepId, "reopen", options)).toMatchObject({ ok: true });
    await transitionStep(f.people.buyer, f.search.id, created.stepId, "start");
    expect(await transitionStep(f.people.partner, f.search.id, created.stepId, "reopen", options)).toMatchObject({ ok: true, step: { status: "todo" } });
    expect((await f.db.select().from(steps))[0].status).toBe("in_progress");
  });
});

describe("docs/specs/plan.md — source reference history", () => {
  beforeEach(resetApp);
  it("retains old and new source references without copying source text", async () => {
    const { updateStep } = await import("../../lib/steps/commands");
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Rule work", reason: "Review", ownerRole: "buyer", domain: "general", sourceKind: "state_rule", sourceUrl: "https://example.com/old", sourceQuote: "OLD PRIVATE QUOTE", sourceRuleKey: "rule.a", sourceRuleVersion: "1" });
    if (!created.ok) throw new Error(created.code);
    await updateStep(f.people.partner, f.search.id, created.stepId, { sourceUrl: "https://example.com/new", sourceRuleVersion: "2", sourceQuote: "NEW PRIVATE QUOTE" });
    const [event] = await f.db.select().from(planEvents);
    expect(event.payload).toMatchObject({ sourceReferences: { old: { kind: "state_rule", ruleKey: "rule.a", ruleVersion: "1", url: "https://example.com/old" }, new: { ruleVersion: "2", url: "https://example.com/new" } } });
    expect(JSON.stringify(event)).not.toContain("PRIVATE QUOTE");
  });
});
