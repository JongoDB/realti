import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { requireDocumentAccess, requireDealAccess, requirePlanAccess, requireStepAccess, listAccessibleSteps, listAccessibleDocuments } from "../../lib/authz";
import { createDeal, closeDeal, enrollAgent, enrollFromVerifiedInvite, removeParticipant } from "../../lib/deals/commands";
import { createDocument, attachDocument, deleteDocument, grantDocument, revokeDocumentGrant } from "../../lib/documents/commands";
import { memberships, participants, steps, user } from "../../lib/db/schema";
import { removeMember } from "../../lib/members";
import { createStep, transitionStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

async function fixture() {
  const f = await commandFixture();
  const result = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
  if (!result.ok) throw new Error(result.code);
  return { ...f, dealId: result.dealId };
}
const work = { title: "Review", reason: "Review the next action", domain: "general", ownerRole: "agent" };

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it.each(["lender", "title"])("rejects %s enrollment for an active search agent", async role => {
    const f = await fixture();
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.other, role: "realtor" });
    expect(await enrollFromVerifiedInvite(f.people.other, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role })).toEqual({ ok: false, code: "validation" });
  });
  it("permits a fresh non-agent invitation after a historical membership was removed", async () => {
    const f = await fixture();
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.other, role: "family", createdAt: new Date("2020-01-01"), removedAt: new Date("2021-01-01") });
    expect(await enrollFromVerifiedInvite(f.people.other, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "lender" })).toMatchObject({ ok: true });
    expect(await requireDealAccess(f.people.other, f.search.id, f.dealId)).toMatchObject({ ok: true, role: "lender" });
    const task = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId, ownerRole: "lender", assignedUserId: f.people.other });
    if (!task.ok) throw new Error(task.code);
    await transitionStep(f.people.other, f.search.id, task.stepId, "complete");
    expect(await requireStepAccess(f.people.other, f.search.id, task.stepId, "read")).toMatchObject({ ok: true, step: { completedBy: { role: "lender" } } });
  });
  it("denies non-agent access after a contained legacy membership removal even if its epoch stayed unchanged", async () => {
    const f = await fixture();
    // A row produced by the reviewed bug: membership active at non-agent enrollment.
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.other, role: "realtor", createdAt: new Date("2020-01-01") });
    const [p] = await f.db.insert(participants).values({ dealId: f.dealId, userId: f.people.other, role: "lender", invitedByUserId: f.people.buyer, createdAt: new Date("2021-01-01") }).returning();
    await f.db.execute(sql`create function public.fail_review_revoke() returns trigger language plpgsql as $$ begin raise exception 'contained fault'; end $$`);
    await f.db.execute(sql`create trigger fail_review_revoke before update on participants for each row execute function public.fail_review_revoke()`);
    try {
      await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.other));
      // Repair is still forced to fail: denial cannot depend on successful persistence.
      expect(await requireDealAccess(f.people.other, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
      const [stale] = await f.db.select().from(participants).where(eq(participants.id, p.id));
      expect(stale.removedAt).toBeNull();
    } finally {
      await f.db.execute(sql`drop trigger fail_review_revoke on participants`);
      await f.db.execute(sql`drop function public.fail_review_revoke()`);
    }
    expect(await requireDealAccess(f.people.other, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    const [removed] = await f.db.select().from(participants).where(eq(participants.id, p.id));
    expect(removed.removedAt).not.toBeNull();
  });
  it("denies a non-agent when a later first-insert agent membership becomes active", async () => {
    const f = await fixture();
    await enrollFromVerifiedInvite(f.people.other, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "lender" });
    await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.other, role: "realtor" });
    expect(await requireDealAccess(f.people.other, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
  });
  it.each(["agent", "partner"])("removeMember repairs contained revocation and clears only the removed %s's unfinished work", async role => {
    const f = await fixture();
    const open = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId, ownerRole: role, assignedUserId: f.people[role] });
    const plan = await createStep(f.people.buyer, f.search.id, { ...work, ownerRole: role, assignedUserId: f.people[role] });
    const done = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId, ownerRole: role, assignedUserId: f.people[role] });
    const other = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId, ownerRole: "buyer", assignedUserId: f.people.buyer });
    if (!open.ok || !plan.ok || !done.ok || !other.ok) throw new Error("fixture failed");
    await transitionStep(f.people[role], f.search.id, done.stepId, "complete");
    await f.db.execute(sql`create function public.fail_nested_review() returns trigger language plpgsql as $$ begin if pg_trigger_depth() > 1 then raise exception 'contained nested failure'; end if; return new; end $$`);
    await f.db.execute(sql`create trigger fail_nested_review before update on steps for each row execute function public.fail_nested_review()`);
    try { expect(await removeMember(f.people.buyer, f.search.id, f.people[role])).toMatchObject({ ok: true }); }
    finally {
      await f.db.execute(sql`drop trigger fail_nested_review on steps`);
      await f.db.execute(sql`drop function public.fail_nested_review()`);
    }
    for (const id of [open.stepId, plan.stepId]) {
      const [row] = await f.db.select().from(steps).where(eq(steps.id, id));
      expect(row.assignedUserId).toBeNull();
    }
    if (role === "agent") {
      const [participant] = await f.db.select().from(participants).where(eq(participants.userId, f.people.agent));
      expect(participant.removedAt).not.toBeNull();
    }
    const [historical] = await f.db.select().from(steps).where(eq(steps.id, done.stepId));
    expect(historical.assignedUserId).toBe(f.people[role]);
    expect(historical.completedByUserId).toBe(f.people[role]);
    const [unchanged] = await f.db.select().from(steps).where(eq(steps.id, other.stepId));
    expect(unchanged.assignedUserId).toBe(f.people.buyer);
  });
});

describe("docs/specs/deal-model.md", () => {
  beforeEach(resetApp);
  it("returns not_found for an unassigned light role's empty resource lists", async () => {
    const f = await fixture();
    await enrollFromVerifiedInvite(f.people.inspector, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "inspector" });
    expect(await listAccessibleSteps(f.people.inspector, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
    expect(await listAccessibleDocuments(f.people.inspector, f.search.id, f.dealId)).toEqual({ ok: false, code: "not_found" });
  });
  it.each(["agent", "lender", "inspector"])("projects Step people as names and roles for %s without account IDs", async role => {
    const f = await fixture();
    await f.db.update(user).set({ name: "Bea Buyer" }).where(eq(user.id, f.people.buyer));
    await f.db.update(user).set({ name: "Rae Professional" }).where(eq(user.id, f.people[role]));
    if (role !== "agent") await enrollFromVerifiedInvite(f.people[role], f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role });
    const created = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId, ownerRole: role, assignedUserId: f.people[role] });
    if (!created.ok) throw new Error(created.code);
    await transitionStep(f.people[role], f.search.id, created.stepId, "complete");
    const result = await requireStepAccess(f.people[role], f.search.id, created.stepId, "read");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const field of ["assignedUserId", "createdByUserId", "completedByUserId"]) expect(result.step).not.toHaveProperty(field);
    expect(result.step).toMatchObject({ assignedTo: { name: "Rae Professional", role }, createdBy: { name: "Bea Buyer", role: "buyer" }, completedBy: { name: "Rae Professional", role } });
    expect(JSON.stringify(result.step)).not.toContain(f.people[role]);
    const household = await requireStepAccess(f.people.partner, f.search.id, created.stepId, "read");
    expect(household).toMatchObject({ ok: true, step: { assignedUserId: f.people[role], completedByUserId: f.people[role] } });
  });
  it.each(["agent", "lender", "inspector"])("projects granted document uploader names and roles for %s without account IDs", async role => {
    const f = await fixture();
    await f.db.update(user).set({ name: "Bea Buyer" }).where(eq(user.id, f.people.buyer));
    if (role !== "agent") await enrollFromVerifiedInvite(f.people[role], f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role });
    const created = await createDocument(f.people.buyer, f.search.id, { dealId: f.dealId, type: "purchase_contract", title: "Contract" });
    if (!created.ok) throw new Error(created.code);
    const [participant] = await f.db.select().from(participants).where(eq(participants.userId, f.people[role]));
    await grantDocument(f.people.buyer, f.search.id, created.documentId, participant.id);
    const single = await requireDocumentAccess(f.people[role], f.search.id, created.documentId, "read");
    const listed = await listAccessibleDocuments(f.people[role], f.search.id, f.dealId);
    expect(single.ok && listed.ok).toBe(true);
    if (!single.ok || !listed.ok) return;
    for (const document of [single.document, ...listed.documents]) {
      expect(document).not.toHaveProperty("uploadedByUserId");
      expect(document).toMatchObject({ uploadedBy: { name: "Bea Buyer", role: "buyer" } });
      expect(JSON.stringify(document)).not.toContain(f.people.buyer);
    }
    expect(await requireDocumentAccess(f.people.partner, f.search.id, created.documentId, "read")).toMatchObject({ ok: true, document: { uploadedByUserId: f.people.buyer } });
  });
  it("enforces the missing partner, agent and lender mutation denials", async () => {
    const f = await fixture();
    const document = await createDocument(f.people.buyer, f.search.id, { dealId: f.dealId, title: "Contract", type: "purchase_contract" });
    const step = await createStep(f.people.buyer, f.search.id, { ...work, dealId: f.dealId });
    if (!document.ok || !step.ok) throw new Error("fixture failed");
    const [agent] = await f.db.select().from(participants).where(eq(participants.userId, f.people.agent));
    await grantDocument(f.people.buyer, f.search.id, document.documentId, agent.id);
    expect(await removeParticipant(f.people.partner, f.search.id, agent.id)).toEqual({ ok: false, code: "forbidden" });
    expect(await enrollAgent(f.people.partner, f.search.id, f.dealId, f.people.other)).toEqual({ ok: false, code: "forbidden" });
    expect(await deleteDocument(f.people.partner, f.search.id, document.documentId)).toEqual({ ok: false, code: "forbidden" });
    expect(await revokeDocumentGrant(f.people.partner, f.search.id, document.documentId, agent.id)).toEqual({ ok: false, code: "forbidden" });
    expect(await createStep(f.people.agent, f.search.id, { ...work, dealId: f.dealId })).toEqual({ ok: false, code: "forbidden" });
    expect(await attachDocument(f.people.agent, f.search.id, step.stepId, document.documentId)).toEqual({ ok: false, code: "forbidden" });
    await enrollFromVerifiedInvite(f.people.lender, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "lender" });
    expect(await requirePlanAccess(f.people.lender, f.search.id)).toEqual({ ok: false, code: "not_found" });
  });
  it("hides another Deal in the same search from an enrolled light role", async () => {
    const f = await fixture();
    await enrollFromVerifiedInvite(f.people.inspector, f.search.id, { invitedByUserId: f.people.buyer, dealId: f.dealId, role: "inspector" });
    await closeDeal(f.people.buyer, f.search.id, f.dealId, "2026-11-02");
    const other = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-03" });
    if (!other.ok) throw new Error(other.code);
    const step = await createStep(f.people.buyer, f.search.id, { ...work, dealId: other.dealId });
    if (!step.ok) throw new Error(step.code);
    expect(await requireDealAccess(f.people.inspector, f.search.id, other.dealId)).toEqual({ ok: false, code: "not_found" });
    expect(await requireStepAccess(f.people.inspector, f.search.id, step.stepId, "read")).toEqual({ ok: false, code: "not_found" });
  });
  it("has no lender or light-role enrollment Server Action or route", () => {
    function sources(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? sources(join(dir, entry.name)) : /\.[jt]sx?$/.test(entry.name) ? [readFileSync(join(dir, entry.name), "utf8")] : []);
    }
    expect(sources("app").join("\n")).not.toMatch(/enrollFromVerifiedInvite|enroll(?:Lender|Light|Title|Attorney|Inspector|Insurance)/);
  });
});
