import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createStep, transitionStep, updateStep } from "../../lib/steps/commands";
import { createDeal, enrollFromVerifiedInvite, removeParticipant } from "../../lib/deals/commands";
import { createDocument, attachDocument } from "../../lib/documents/commands";
import { readStepCompletion } from "../../lib/plans/completion";
import { saveIntake } from "../../lib/plans/intake";
import { planEvents, stepDocuments, steps, user } from "../../lib/db/schema";
import { stepVersion } from "../../lib/steps/events";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

async function inspection() {
  const f = await commandFixture();
  await f.db.update(user).set({ name: "Private Inspector Name" }).where(eq(user.id, f.people.inspector));
  const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
  if (!deal.ok) throw new Error(deal.code);
  const invite = { dealId: deal.dealId, role: "inspector", invitedByUserId: f.people.buyer };
  const participant = await enrollFromVerifiedInvite(f.people.inspector, f.search.id, invite);
  const created = await createStep(f.people.buyer, f.search.id, { title: "Inspection", reason: "Review", ownerRole: "inspector", domain: "inspection", dealId: deal.dealId });
  const doc = await createDocument(f.people.buyer, f.search.id, { title: "Report", type: "inspection_report", dealId: deal.dealId });
  if (!created.ok || !doc.ok || !participant.ok) throw new Error("fixture_failed");
  await attachDocument(f.people.buyer, f.search.id, created.stepId, doc.documentId);
  return { ...f, stepId: created.stepId, participantId: participant.participantId, invite };
}
describe("docs/specs/plan.md — reviewed command privacy and retries", () => {
  beforeEach(resetApp);
  it("does not retain a display name in any event payload after user erasure", async () => {
    const f = await inspection();
    const current = await readStepCompletion(f.people.buyer, f.search.id, f.stepId);
    if (!current.ok) throw new Error(current.code);
    const input = { mutationId: crypto.randomUUID(), expectedVersion: current.view.version };
    expect(await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector }, input)).toMatchObject({ ok: true, sharingNotice: expect.stringContaining("Private Inspector Name") });
    await f.db.delete(user).where(eq(user.id, f.people.inspector));
    const events = await f.db.select().from(planEvents);
    expect(events[0].payload).toMatchObject({ sharing: { shared: true, participantId: f.participantId } });
    expect(JSON.stringify(events.map(event => event.payload))).not.toContain("Private Inspector Name");
    expect(await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector }, input)).toMatchObject({ ok: true, sharingNotice: null });
  });
  it("re-selecting a re-enrolled inspector rebinds completed attachments and records the assignment", async () => {
    const f = await inspection();
    await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector });
    await transitionStep(f.people.partner, f.search.id, f.stepId, "complete", { note: "Reviewed with inspector" });
    await removeParticipant(f.people.buyer, f.search.id, f.participantId);
    const next = await enrollFromVerifiedInvite(f.people.inspector, f.search.id, f.invite);
    if (!next.ok) throw new Error(next.code);
    const before = (await f.db.select().from(planEvents)).length;
    expect(await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector })).toMatchObject({ ok: true, sharingNotice: expect.stringContaining("Private Inspector Name") });
    expect((await f.db.select().from(stepDocuments))[0].sharedWithParticipantId).toBe(next.participantId);
    expect((await f.db.select().from(planEvents)).slice(before)).toMatchObject([{ event: "step.assignment_changed" }]);
  });
  it("rejects another actor reusing completion and edit mutation receipts", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const options = { mutationId: crypto.randomUUID() };
    expect(await transitionStep(f.people.partner, f.search.id, created.stepId, "complete", options)).toMatchObject({ ok: true });
    expect(await transitionStep(f.people.buyer, f.search.id, created.stepId, "complete", options)).toEqual({ ok: false, code: "validation" });
    const current = await readStepCompletion(f.people.partner, f.search.id, created.stepId);
    if (!current.ok) throw new Error(current.code);
    const edit = { mutationId: crypto.randomUUID(), expectedVersion: current.view.version };
    expect(await updateStep(f.people.partner, f.search.id, created.stepId, { title: "Edited" }, edit)).toMatchObject({ ok: true });
    expect(await updateStep(f.people.buyer, f.search.id, created.stepId, { title: "Edited" }, edit)).toEqual({ ok: false, code: "validation" });
  });
  it("keeps Plan intake and Step completion receipts bound to their original command", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const intake = { mutationId: crypto.randomUUID(), expectedRevision: 0, answers: { "household.financing": "cash" } };
    const saved = await saveIntake(f.people.buyer, f.search.id, intake);
    expect(saved).toEqual({ ok: true, revision: 1 });
    const current = await readStepCompletion(f.people.buyer, f.search.id, created.stepId);
    if (!current.ok) throw new Error(current.code);
    expect(await transitionStep(f.people.buyer, f.search.id, created.stepId, "complete", { mutationId: intake.mutationId, expectedVersion: current.view.version })).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(steps))[0].status).toBe("todo");
    const completion = { mutationId: crypto.randomUUID(), expectedVersion: current.view.version };
    const completed = await transitionStep(f.people.buyer, f.search.id, created.stepId, "complete", completion);
    expect(completed).toMatchObject({ ok: true });
    expect(await saveIntake(f.people.buyer, f.search.id, { ...intake, mutationId: completion.mutationId, expectedRevision: 1, answers: { "household.homeToSell": true } })).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.buyer, f.search.id, { ...intake, expectedRevision: 999 })).toEqual(saved);
    expect(await transitionStep(f.people.buyer, f.search.id, created.stepId, "complete", completion)).toEqual(completed);
    expect(await f.db.select().from(planEvents)).toHaveLength(2);
  });
  it("does not write or log a no-op; a stale no-op retry cannot replace a later edit", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    const read = await readStepCompletion(f.people.partner, f.search.id, created.stepId);
    if (!read.ok) throw new Error(read.code);
    const options = { mutationId: crypto.randomUUID(), expectedVersion: read.view.version };
    const log = vi.spyOn(console, "log");
    try {
      expect(await updateStep(f.people.partner, f.search.id, created.stepId, {}, options)).toMatchObject({ ok: true });
      expect(await f.db.select().from(planEvents)).toHaveLength(0);
      expect(log).not.toHaveBeenCalled();
      await updateStep(f.people.buyer, f.search.id, created.stepId, { title: "Later edit" });
      expect(await updateStep(f.people.partner, f.search.id, created.stepId, { title: "Work" }, options)).toEqual({ ok: false, code: "stale_step" });
    } finally { log.mockRestore(); }
  });
  it("does not log completion if commit rolls back", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!created.ok) throw new Error(created.code);
    // Deferred constraint trigger fails COMMIT after the event INSERT succeeded.
    await f.db.execute(sql`create function rlt46_fail_commit() returns trigger language plpgsql as $$ begin raise exception 'fixture commit failure'; end $$`);
    await f.db.execute(sql`create constraint trigger rlt46_fail_commit after insert on plan_events deferrable initially deferred for each row execute function rlt46_fail_commit()`);
    const log = vi.spyOn(console, "log");
    try {
      await expect(transitionStep(f.people.partner, f.search.id, created.stepId, "complete")).rejects.toThrow();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      await f.db.execute(sql`drop trigger rlt46_fail_commit on plan_events`);
      await f.db.execute(sql`drop function rlt46_fail_commit()`);
    }
  });
  it("an opaque version excludes hidden content while hidden-field edits still invalidate it", async () => {
    const f = await commandFixture();
    const doc = await createDocument(f.people.buyer, f.search.id, { title: "Agreement", type: "buyer_agreement" });
    if (!doc.ok) throw new Error(doc.code);
    const created = await createStep(f.people.buyer, f.search.id, { title: "Work", reason: "Review", ownerRole: "agent", assignedUserId: f.people.agent, domain: "general", sourceKind: "document", sourceDocumentId: doc.documentId, sourceQuote: "HIDDEN TEXT" });
    if (!created.ok) throw new Error(created.code);
    const [step] = await f.db.select().from(steps).where(eq(steps.id, created.stepId));
    expect(stepVersion({ ...step, sourceQuote: "OTHER HIDDEN TEXT" }, 0, true)).toBe(stepVersion(step, 0, true));
    const read = await readStepCompletion(f.people.agent, f.search.id, created.stepId);
    if (!read.ok) throw new Error(read.code);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(step.updatedAt);
    try {
      await updateStep(f.people.buyer, f.search.id, created.stepId, { sourceQuote: "Changed hidden text" });
      expect(await transitionStep(f.people.agent, f.search.id, created.stepId, "complete", { mutationId: crypto.randomUUID(), expectedVersion: read.view.version })).toEqual({ ok: false, code: "stale_step" });
    } finally { vi.useRealTimers(); }
  });
});

describe("docs/specs/plan.md — legacy revocation version safety", () => {
  beforeEach(resetApp);
  it.each([false, true])("a legacy revocation cannot recreate an old token (initially unassigned: %s)", async initiallyUnassigned => {
    const f = await inspection();
    if (!initiallyUnassigned) await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector });
    const [original] = await f.db.select().from(steps).where(eq(steps.id, f.stepId));
    const read = await readStepCompletion(f.people.partner, f.search.id, f.stepId);
    if (!read.ok) throw new Error(read.code);
    if (initiallyUnassigned) {
      await updateStep(f.people.buyer, f.search.id, f.stepId, { assignedUserId: f.people.inspector, reason: "Changed during the assignment" });
    }
    // Reproduce the legacy trigger's assignment clear and reused timestamp.
    // This is an isolated PGlite fixture, not a new migration or live DB write.
    await f.db.update(steps).set({ assignedUserId: null, updatedAt: original.updatedAt }).where(eq(steps.id, f.stepId));
    const current = await readStepCompletion(f.people.partner, f.search.id, f.stepId);
    if (!current.ok) throw new Error(current.code);
    expect(current.view.version).not.toBe(read.view.version);
    expect(await transitionStep(f.people.partner, f.search.id, f.stepId, "complete", { mutationId: crypto.randomUUID(), expectedVersion: read.view.version, note: "Reviewed" })).toEqual({ ok: false, code: "stale_step" });
  });
});
