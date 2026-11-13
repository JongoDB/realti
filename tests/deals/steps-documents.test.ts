import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { listAccessibleSteps, requireDocumentAccess, requireStepAccess } from "../../lib/authz";
import { createDeal, terminateDeal, closeDeal } from "../../lib/deals/commands";
import { createDocument, deleteDocument, grantDocument, attachDocument, updateDocument } from "../../lib/documents/commands";
import { documents, memberships, participants, steps } from "../../lib/db/schema";
import { updatePlanFacts } from "../../lib/plans/commands";
import { createStep, updateStep, transitionStep, deleteStep } from "../../lib/steps/commands";
import { commandFixture } from "./command-fixtures";
import { resetApp } from "../helpers/db";

async function fixture() {
  const f = await commandFixture();
  const d = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
  if (!d.ok) throw new Error(d.code);
  return { ...f, dealId: d.dealId };
}
const base = { title: "Check contract", reason: "Review the confirmed deadline", ownerRole: "attorney", domain: "general" };
const validSource = { sourceKind: "state_rule", sourceUrl: "https://example.com/rule", sourceQuote: "Quoted rule", sourceRuleKey: "TX.review", sourceRuleVersion: "v1" };

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it("validates typed household facts without granting Plan facts to agents", async () => {
    const f = await fixture();
    expect(await updatePlanFacts(f.people.partner, f.search.id, { financing_type: "cash", first_time_buyer: null, well: false })).toMatchObject({ ok: true });
    expect(await updatePlanFacts(f.people.agent, f.search.id, { financing_type: "cash" })).toEqual({ ok: false, code: "forbidden" });
    for (const facts of [{ well: "false" }, { financing_type: "made_up" }, { county: "not a fact" }]) expect(await updatePlanFacts(f.people.buyer, f.search.id, facts)).toEqual({ ok: false, code: "validation" });
  });
  it.each([
    { ...validSource, periodDays: 5, dayBasis: "calendar", countsFromKey: "contract_effective", countsFromOn: "2026-11-01", countingConvention: { version: 1, state: "TX", anchor: "exclude" } },
    { ...validSource, sourceRuleKey: "CA.review", periodDays: 3, dayBasis: "business", countsFromKey: "disclosure_received", countingConvention: { version: 1, calendar: "CA-holidays", timezone: "America/Los_Angeles" } },
    { ...validSource, periodDays: null, dayBasis: null, countsFromKey: null, countingConvention: { version: 1, annual: { month: 3, day: 1 } } },
    { sourceKind: "manual", dueOn: "2027-03-01" },
  ])("round-trips supplied source and counting inputs without deadline arithmetic: %j", async extra => {
    const f = await fixture();
    const result = await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId, ...extra });
    if (!result.ok) throw new Error(result.code);
    const [stored] = await f.db.select().from(steps).where(eq(steps.id, result.stepId));
    expect(stored).toMatchObject(extra);
    expect(stored.dueOn).toBe("dueOn" in extra ? extra.dueOn : null);
  });
  it.each([
    { title: "" }, { title: "x".repeat(201) }, { reason: "x".repeat(4001) }, { ownerRole: "family" }, { domain: "budget" },
    { status: "done" }, { completedByUserId: "made-up" }, { dueOn: "2026-02-30" }, { dueOn: "2026-1-1" },
    { sourceUrl: "http://example.com", sourceQuote: "quote" }, { sourceQuote: "missing URL" }, { sourceKind: "document", sourceQuote: "no link" },
    { sourceKind: "state_rule" }, { ...validSource, sourceRuleVersion: null }, { sourceLocator: "x".repeat(501) },
    { sourceQuote: "x".repeat(20001), sourceUrl: "https://example.com" }, { periodDays: 5 }, { dayBasis: "business" }, { countsFromKey: "contract_effective" },
    { periodDays: 5, dayBasis: "business" }, { periodDays: 3661, dayBasis: "calendar", countsFromKey: "contract_effective" },
    { periodDays: 1.5, dayBasis: "calendar", countsFromKey: "contract_effective" }, { countingConvention: [] },
  ])("rejects malformed Step inputs after authorization: %j", async extra => {
    const f = await fixture();
    expect(await createStep(f.people.partner, f.search.id, { ...base, dealId: f.dealId, ...extra })).toEqual({ ok: false, code: "validation" });
  });
  it("preserves source, deadline and counting inputs when editing only a Step title", async () => {
    const f = await fixture();
    const created = await createStep(f.people.buyer, f.search.id, { ...base, ...validSource, dealId: f.dealId, dueOn: "2027-03-01", periodDays: 5, dayBasis: "calendar", countsFromKey: "contract_effective" });
    if (!created.ok) throw new Error(created.code);
    expect(await updateStep(f.people.partner, f.search.id, created.stepId, { title: "New title" })).toMatchObject({ ok: true });
    const [stored] = await f.db.select().from(steps).where(eq(steps.id, created.stepId));
    expect(stored).toMatchObject({ ...validSource, title: "New title", dueOn: "2027-03-01", periodDays: 5, dayBasis: "calendar", countsFromKey: "contract_effective" });
  });
  it("projects missing manual sources and unknown dates explicitly", async () => {
    const f = await fixture();
    const created = await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId });
    if (!created.ok) throw new Error(created.code);
    expect(await requireStepAccess(f.people.buyer, f.search.id, created.stepId, "read")).toMatchObject({ ok: true, step: {
      dueOn: null, sourceAvailable: false, sourceNotice: "Source: Not on file · Ask your agent or attorney",
    } });
  });
  it("records the actual household completer before a professional joins and enforces transitions", async () => {
    const f = await fixture();
    const created = await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId });
    if (!created.ok) throw new Error(created.code);
    const id = created.stepId;
    expect(await transitionStep(f.people.partner, f.search.id, id, "start")).toMatchObject({ ok: true, step: { status: "in_progress" } });
    expect(await transitionStep(f.people.partner, f.search.id, id, "reopen")).toMatchObject({ ok: true, step: { status: "todo" } });
    const done = await transitionStep(f.people.partner, f.search.id, id, "complete", { note: "Reviewed with the attorney" });
    expect(done).toMatchObject({ ok: true, step: { completedByUserId: f.people.partner, status: "done" } });
    expect(await transitionStep(f.people.buyer, f.search.id, id, "complete")).toEqual({ ok: false, code: "illegal_transition" });
    const [stored] = await f.db.select().from(steps).where(eq(steps.id, id));
    expect(stored.completedByUserId).toBe(f.people.partner);
    expect(await transitionStep(f.people.buyer, f.search.id, id, "reopen")).toMatchObject({ ok: true, step: { completedAt: null, completedByUserId: null, completedActorErased: false } });
  });
  it("hides private document source excerpts from a visible Step and defaults metadata to household-only", async () => {
    const f = await fixture();
    const doc = await createDocument(f.people.buyer, f.search.id, { dealId: f.dealId, title: "Contract secret", type: "purchase_contract" });
    if (!doc.ok) throw new Error(doc.code);
    const step = await createStep(f.people.partner, f.search.id, { ...base, dealId: f.dealId, sourceKind: "document", sourceDocumentId: doc.documentId, sourceQuote: "PRIVATE CONTRACT QUOTE", sourceLocator: "Private clause 8" });
    if (!step.ok) throw new Error(step.code);
    expect(await requireStepAccess(f.people.agent, f.search.id, step.stepId, "read")).toMatchObject({ ok: true, step: { sourceQuote: null, sourceDocumentId: null, sourceLocator: null, sourceAvailable: false } });
    expect(await requireDocumentAccess(f.people.agent, f.search.id, doc.documentId, "read")).toEqual({ ok: false, code: "not_found" });
    const [p] = await f.db.select().from(participants).where(eq(participants.userId, f.people.agent));
    await grantDocument(f.people.buyer, f.search.id, doc.documentId, p.id);
    expect(await requireStepAccess(f.people.agent, f.search.id, step.stepId, "read")).toMatchObject({ ok: true, step: { sourceQuote: "PRIVATE CONTRACT QUOTE", sourceAvailable: true } });
    await deleteDocument(f.people.buyer, f.search.id, doc.documentId);
    expect(await requireStepAccess(f.people.buyer, f.search.id, step.stepId, "read")).toMatchObject({ ok: true, step: { sourceQuote: null, sourceAvailable: false } });
    const [stored] = await f.db.select().from(steps).where(eq(steps.id, step.stepId));
    expect(stored.sourceQuote).toBe("PRIVATE CONTRACT QUOTE");
    expect(await updateStep(f.people.partner, f.search.id, step.stepId, { title: "Source now unavailable" })).toMatchObject({ ok: true });
    const [edited] = await f.db.select().from(steps).where(eq(steps.id, step.stepId));
    expect(edited.sourceQuote).toBe("PRIVATE CONTRACT QUOTE");
    const [metadata] = await f.db.select().from(documents).where(eq(documents.id, doc.documentId));
    expect(metadata.storageRef).toBeNull();
  });
  it("keeps scopes immutable, rejects mismatched links and underwriting categories", async () => {
    const f = await fixture();
    const planDoc = await createDocument(f.people.buyer, f.search.id, { title: "Plan doc", type: "buyer_agreement" });
    if (!planDoc.ok) throw new Error(planDoc.code);
    const step = await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId });
    if (!step.ok) throw new Error(step.code);
    expect(await attachDocument(f.people.partner, f.search.id, step.stepId, planDoc.documentId)).toEqual({ ok: false, code: "not_found" });
    expect(await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId, sourceKind: "document", sourceQuote: "private", sourceDocumentId: planDoc.documentId })).toEqual({ ok: false, code: "not_found" });
    expect(await updateStep(f.people.buyer, f.search.id, step.stepId, { dealId: null })).toEqual({ ok: false, code: "validation" });
    expect(await updateDocument(f.people.buyer, f.search.id, planDoc.documentId, { dealId: f.dealId })).toEqual({ ok: false, code: "validation" });
    expect(await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId, assignedUserId: f.people.other })).toEqual({ ok: false, code: "not_found" });
    for (const type of ["bank_statement", "pay_stub", "tax_return", "other"]) expect(await createDocument(f.people.buyer, f.search.id, { title: "Underwriting", type })).toEqual({ ok: false, code: "validation" });
  });
  it("excludes terminated Steps from actionable work while closed Deal post-closing work remains editable", async () => {
    const f = await fixture();
    const s = await createStep(f.people.buyer, f.search.id, { ...base, dealId: f.dealId });
    if (!s.ok) throw new Error(s.code);
    await terminateDeal(f.people.buyer, f.search.id, f.dealId, "2026-11-02");
    expect(await requireStepAccess(f.people.partner, f.search.id, s.stepId, "read")).toMatchObject({ ok: true });
    expect(await listAccessibleSteps(f.people.buyer, f.search.id, f.dealId, { actionable: true })).toEqual({ ok: true, steps: [] });
    for (const action of ["start", "complete", "reopen", "edit", "delete"] as const) expect(await requireStepAccess(f.people.partner, f.search.id, s.stepId, action)).toEqual({ ok: false, code: "illegal_transition" });
    const next = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-03" });
    if (!next.ok) throw new Error(next.code);
    await closeDeal(f.people.buyer, f.search.id, next.dealId, "2026-11-04");
    const post = await createStep(f.people.buyer, f.search.id, { ...base, dealId: next.dealId });
    if (!post.ok) throw new Error(post.code);
    expect(await transitionStep(f.people.partner, f.search.id, post.stepId, "complete", { note: "Reviewed after closing" })).toMatchObject({ ok: true });
    expect(await deleteStep(f.people.buyer, f.search.id, post.stepId)).toMatchObject({ ok: true });
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.agent));
  });
});
