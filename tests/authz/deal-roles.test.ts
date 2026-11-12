import { eq, sql } from "drizzle-orm";
import { memberships, participants, steps, stepDocuments } from "../../lib/db/schema";
import { requireDocumentAccess, listDealParticipants, listAccessibleSteps, listAccessibleDocuments, toWorkspaceRole } from "../../lib/authz";
import { inviteMember, acceptInvite } from "../../lib/invites";
import { enrollAgent, removeParticipant } from "../../lib/deals/commands";
import { createDocument, attachDocument, detachDocument, grantDocument, revokeDocumentGrant } from "../../lib/documents/commands";
import { transitionStep, updateStep } from "../../lib/steps/commands";
import { beforeEach, describe, expect, it } from "vitest";
import { requireDealAccess, requirePlanAccess, requireStepAccess } from "../../lib/authz";
import { closeDeal, createDeal, enrollFromVerifiedInvite } from "../../lib/deals/commands";
import { createStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it.each(["buyer", "partner", "family", "agent", "lender", "title", "attorney", "inspector", "insurance"])("%s has scoped allowed and denied access", async role => {
    const { people, search, home } = await commandFixture();
    const deal = await createDeal(people.buyer, search.id, { homeId: home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    if (!["buyer", "partner", "family", "agent"].includes(role)) {
      expect(await enrollFromVerifiedInvite(people[role], search.id, { invitedByUserId: people.buyer, dealId: deal.dealId, role })).toMatchObject({ ok: true });
    }
    const step = await createStep(people.buyer, search.id, { dealId: deal.dealId, title: "Review", reason: "Review the next action", domain: "general", ownerRole: role === "family" ? "buyer" : role, assignedUserId: role === "family" ? null : people[role] });
    if (!step.ok) throw new Error(step.code);
    expect(await requireStepAccess(people[role], search.id, step.stepId, "read")).toMatchObject(role === "family" ? { ok: false, code: "not_found" } : { ok: true });
    expect(await requireDealAccess(people[role], crypto.randomUUID(), deal.dealId)).toEqual({ ok: false, code: "not_found" });
    if (role === "family") expect(await requirePlanAccess(people.family, search.id)).toEqual({ ok: false, code: "not_found" });
    else if (role !== "buyer" && role !== "partner") expect(await requireStepAccess(people[role], search.id, step.stepId, "edit")).toEqual({ ok: false, code: "forbidden" });
  });
});

async function room() {
  const f = await commandFixture();
  const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
  if (!deal.ok) throw new Error(deal.code);
  for (const role of ["lender", "title", "attorney", "inspector", "insurance"]) {
    const result = await enrollFromVerifiedInvite(f.people[role], f.search.id, { invitedByUserId: f.people.buyer, dealId: deal.dealId, role });
    if (!result.ok) throw new Error(result.code);
  }
  return { ...f, dealId: deal.dealId };
}
async function task(f: Awaited<ReturnType<typeof room>>, extra: Record<string, unknown> = {}) {
  const r = await createStep(f.people.buyer, f.search.id, { dealId: f.dealId, title: "Review", reason: "Review required", domain: "general", ownerRole: "inspector", ...extra });
  if (!r.ok) throw new Error(r.code);
  return r.stepId;
}
async function doc(f: Awaited<ReturnType<typeof room>>) {
  const r = await createDocument(f.people.partner, f.search.id, { dealId: f.dealId, type: "inspection_report", title: "Private report" });
  if (!r.ok) throw new Error(r.code);
  return r.documentId;
}

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it("adapts legacy realtor and fails closed on unknown roles", () => {
    expect(toWorkspaceRole("realtor")).toBe("agent");
    expect(toWorkspaceRole("agent")).toBeNull(); // only stored search roles enter this adapter
    expect(toWorkspaceRole("unknown")).toBeNull();
  });
  it("projects participant lists by role and lender financing union own assignments", async () => {
    const f = await room();
    const finance = await task(f, { domain: "financing", ownerRole: "buyer" });
    const own = await task(f, { ownerRole: "lender", assignedUserId: f.people.lender });
    const other = await task(f);
    for (const id of [finance, own]) expect(await requireStepAccess(f.people.lender, f.search.id, id, "read")).toMatchObject({ ok: true });
    expect(await requireStepAccess(f.people.lender, f.search.id, finance, "complete")).toEqual({ ok: false, code: "forbidden" });
    expect(await requireStepAccess(f.people.lender, f.search.id, other, "read")).toEqual({ ok: false, code: "not_found" });
    for (const role of ["buyer", "partner"]) {
      const r = await listDealParticipants(f.people[role], f.search.id, f.dealId);
      expect(r.ok && r.participants[0]).toHaveProperty("userId");
    }
    for (const role of ["agent", "lender"]) {
      const r = await listDealParticipants(f.people[role], f.search.id, f.dealId);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.participants.every(p => Object.keys(p).sort().join() === "name,role")).toBe(true);
    }
    for (const role of ["family", "title", "attorney", "inspector", "insurance"]) expect(await listDealParticipants(f.people[role], f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    const listed = await listAccessibleSteps(f.people.lender, f.search.id, f.dealId);
    expect(listed.ok && listed.steps.map(s => s.id).sort()).toEqual([finance, own].sort());
    expect(await listAccessibleDocuments(f.people.family, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
  });
  it("requires a buyer-authorized invite and rejects household professional conflicts", async () => {
    const f = await room();
    for (const role of ["buyer", "partner", "family"]) expect(await enrollFromVerifiedInvite(f.people[role], f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "title" })).toEqual({ ok: false, code: "validation" });
    expect(await enrollFromVerifiedInvite(f.people.other, f.search.id, { invitedByUserId: f.people.partner, dealId: f.dealId, role: "title" })).toEqual({ ok: false, code: "forbidden" });
    expect(await enrollFromVerifiedInvite(null, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "title" })).toEqual({ ok: false, code: "unauthenticated" });
    expect(await enrollAgent(f.people.buyer, f.search.id, f.dealId, f.people.other)).toEqual({ ok: false, code: "validation" });
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.lender, role: "family" });
    expect(await requireDealAccess(f.people.lender, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    const [old] = await f.db.select().from(participants).where(eq(participants.userId, f.people.lender));
    expect(old.removedAt).not.toBeNull();
  });
  it("shares light-role attachments atomically, rebinds on assignment and revokes on detachment", async () => {
    const f = await room();
    const documentId = await doc(f);
    const stepId = await task(f, { assignedUserId: f.people.inspector });
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toEqual({ ok: false, code: "not_found" });
    const attached = await attachDocument(f.people.partner, f.search.id, stepId, documentId);
    expect(attached).toMatchObject({ ok: true });
    expect(attached.ok && attached.sharingNotice).toContain("because it's attached to their step");
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toMatchObject({ ok: true });
    expect(await requireDocumentAccess(f.people.agent, f.search.id, documentId, "read")).toEqual({ ok: false, code: "not_found" });
    expect(await grantDocument(f.people.partner, f.search.id, documentId, "invalid")).toEqual({ ok: false, code: "forbidden" });
    const [inspector] = await f.db.select().from(participants).where(eq(participants.userId, f.people.inspector));
    expect(await grantDocument(f.people.buyer, f.search.id, documentId, inspector.id)).toMatchObject({ ok: true });
    expect(await detachDocument(f.people.partner, f.search.id, stepId, documentId)).toMatchObject({ ok: true });
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toMatchObject({ ok: true });
    await revokeDocumentGrant(f.people.buyer, f.search.id, documentId, inspector.id);
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toEqual({ ok: false, code: "not_found" });
    await attachDocument(f.people.partner, f.search.id, stepId, documentId);
    await updateStep(f.people.partner, f.search.id, stepId, { assignedUserId: null });
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toEqual({ ok: false, code: "not_found" });
  });
  it("does not revive grants or completed attachment bindings after removal and re-enrollment", async () => {
    const f = await room();
    const documentId = await doc(f);
    const stepId = await task(f, { assignedUserId: f.people.inspector });
    await attachDocument(f.people.partner, f.search.id, stepId, documentId);
    await transitionStep(f.people.inspector, f.search.id, stepId, "complete");
    const [old] = await f.db.select().from(participants).where(eq(participants.userId, f.people.inspector));
    await grantDocument(f.people.buyer, f.search.id, documentId, old.id);
    await removeParticipant(f.people.buyer, f.search.id, old.id);
    const fresh = await enrollFromVerifiedInvite(f.people.inspector, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "inspector" });
    expect(fresh.ok && fresh.participantId).not.toBe(old.id);
    expect(await requireDocumentAccess(f.people.inspector, f.search.id, documentId, "read")).toEqual({ ok: false, code: "not_found" });
    const [binding] = await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, stepId));
    expect(binding.sharedWithParticipantId).toBe(old.id);
    const [done] = await f.db.select().from(steps).where(eq(steps.id, stepId));
    expect(done.completedByUserId).toBe(f.people.inspector);
  });
  it.each([true, false])("denies a swallowed legacy DELETE revocation and reconciles before agent re-enrollment (guard first: %s)", async guardFirst => {
    const f = await room();
    const stepId = await task(f, { ownerRole: "agent", assignedUserId: f.people.agent });
    const planStepId = await task(f, { dealId: null, ownerRole: "agent", assignedUserId: f.people.agent });
    const [old] = await f.db.select().from(participants).where(eq(participants.userId, f.people.agent));
    // Error inside the contained trigger: the old DELETE still commits.
    await f.db.execute(sql`create function public.fail_revoke_34b() returns trigger language plpgsql as $$ begin raise exception 'simulated revocation failure'; end $$`);
    await f.db.execute(sql`create trigger fail_revoke_34b before update on participants for each row execute function public.fail_revoke_34b()`);
    try { await f.db.delete(memberships).where(eq(memberships.userId, f.people.agent)); }
    finally {
      await f.db.execute(sql`drop trigger fail_revoke_34b on participants`);
      await f.db.execute(sql`drop function public.fail_revoke_34b()`);
    }
    const [stale] = await f.db.select().from(participants).where(eq(participants.id, old.id));
    expect(stale.removedAt).toBeNull();
    if (guardFirst) expect(await requireDealAccess(f.people.agent, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.agent, role: "realtor" });
    const fresh = await enrollAgent(f.people.buyer, f.search.id, f.dealId, f.people.agent);
    expect(fresh).toMatchObject({ ok: true });
    expect(fresh.ok && fresh.participantId).not.toBe(old.id);
    const [step] = await f.db.select().from(steps).where(eq(steps.id, stepId));
    expect(step.assignedUserId).toBeNull();
    const [planStep] = await f.db.select().from(steps).where(eq(steps.id, planStepId));
    expect(planStep.assignedUserId).toBeNull();
  });
});

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it.each(["realtor", "family"])("fences a legacy remove then accepted %s re-invite even when both trigger revocations fail", async restoredRole => {
    const { mailer } = await resetApp();
    const f = await room();
    const stepId = await task(f, { ownerRole: "agent", assignedUserId: f.people.agent });
    const [old] = await f.db.select().from(participants).where(eq(participants.userId, f.people.agent));
    await f.db.execute(sql`create function public.fail_epoch_34b() returns trigger language plpgsql as $$ begin raise exception 'epoch fault'; end $$`);
    await f.db.execute(sql`create trigger fail_epoch_34b before update on participants for each row execute function public.fail_epoch_34b()`);
    try {
      await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.agent));
      const invited = await inviteMember(f.people.buyer, f.search.id, "agent@example.com", restoredRole);
      expect(invited).toMatchObject({ ok: true });
      const message = mailer.sent.find(m => m.to === "agent@example.com");
      const token = message?.text.match(/\/invite\/([0-9a-f]{64})/)?.[1];
      if (!token) throw new Error("missing invite token");
      expect(await acceptInvite(f.people.agent, token)).toMatchObject({ ok: true });
    } finally {
      await f.db.execute(sql`drop trigger fail_epoch_34b on participants`);
      await f.db.execute(sql`drop function public.fail_epoch_34b()`);
    }
    const [stale] = await f.db.select().from(participants).where(eq(participants.id, old.id));
    expect(stale.removedAt).toBeNull();
    expect(await requireDealAccess(f.people.agent, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    const [repaired] = await f.db.select().from(participants).where(eq(participants.id, old.id));
    expect(repaired.removedAt).not.toBeNull();
    const [step] = await f.db.select().from(steps).where(eq(steps.id, stepId));
    expect(step.assignedUserId).toBeNull();
    if (restoredRole === "realtor") expect(await enrollAgent(f.people.buyer, f.search.id, f.dealId, f.people.agent)).toMatchObject({ ok: true });
    else expect(await enrollAgent(f.people.buyer, f.search.id, f.dealId, f.people.agent)).toEqual({ ok: false, code: "validation" });
  });
  it("hides an unassigned light participant's Deal summary even from a lifecycle mutation", async () => {
    const f = await room();
    expect(await requireDealAccess(f.people.inspector, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    expect(await closeDeal(f.people.inspector, f.search.id, f.dealId, "2026-11-02")).toEqual({ ok: false, code: "not_found" });
    await task(f, { assignedUserId: f.people.inspector });
    expect(await requireDealAccess(f.people.inspector, f.search.id, f.dealId)).toEqual({ ok: true, role: "inspector", deal: { id: f.dealId, status: "under_contract", homeAddress: { addressLine: "1 Main St", city: "Philadelphia", state: "PA", zip: "19107" } } });
    expect(await closeDeal(f.people.inspector, f.search.id, f.dealId, "2026-11-02")).toEqual({ ok: false, code: "forbidden" });
  });
  it("lets professionals complete only their own personally assigned work", async () => {
    const f = await room();
    for (const role of ["agent", "lender", "title", "attorney", "inspector", "insurance"]) {
      const own = await task(f, { ownerRole: role, assignedUserId: f.people[role] });
      const unassigned = await task(f, { ownerRole: role });
      const colleague = await task(f, { ownerRole: "buyer", assignedUserId: f.people.buyer });
      expect(await transitionStep(f.people[role], f.search.id, own, "start")).toMatchObject({ ok: true });
      expect(await transitionStep(f.people[role], f.search.id, own, "complete")).toMatchObject({ ok: true, step: { completedBy: { role } } });
      expect(await transitionStep(f.people[role], f.search.id, own, "reopen")).toMatchObject({ ok: true });
      const [stored] = await f.db.select().from(steps).where(eq(steps.id, own));
      expect(stored.completedByUserId).toBeNull(); // Reopen clears current completion.
      const code = role === "agent" ? "forbidden" : "not_found";
      expect(await transitionStep(f.people[role], f.search.id, unassigned, "complete")).toEqual({ ok: false, code });
      expect(await transitionStep(f.people[role], f.search.id, colleague, "complete")).toEqual({ ok: false, code });
    }
  });
});
