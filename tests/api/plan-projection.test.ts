import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { homes, plans, planStepOrigins, user } from "../../lib/db/schema";
import { createDeal } from "../../lib/deals/commands";
import { addressKey } from "../../lib/jurisdictions/model";
import { usePlanHome } from "../../lib/plans/intake";
import { generatePlan } from "../../lib/plans/generation";
import { createStep, transitionStep, updateStep } from "../../lib/steps/commands";
import { apiFixture } from "./fixtures";
import { writeLedger } from "./plan-ledger";
import { resetApp } from "../helpers/db";
import { changesFixture, reviewPack } from "../plans/changes-fixtures";
import * as review from "../../lib/plans/review";
import * as reminders from "../../lib/notifications/reminder-view";
import type { RuleSourceView } from "../../components/realti/rule-source";
import type { StepDateView } from "../../components/realti/plan/step-detail";

async function api() {
  const path = "../../lib/api/v1/plan-read";
  const reader = await import(path).catch(() => ({})) as typeof import("../../lib/api/v1/plan-read");
  expect(reader.readPlanApi, "99d exposes the passive role-safe Plan reader").toBeTypeOf("function");
  expect(reader.readPlanStepApi, "99d exposes the passive household Step reader").toBeTypeOf("function");
  return reader;
}
describe("docs/specs/native-apps.md — passive Plan wire projection", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("projects actual names and scoped completion history without raw CORE identities or events", async () => {
    const f = await apiFixture();
    await f.db.update(user).set({ name: "CaseyCanary Buyer", email: "CaseyCanary@example.invalid" }).where(eq(user.id, f.actors.buyer.userId));
    await f.db.update(user).set({ name: null, email: "PRIVATE_PARTNER_LOCAL@example.invalid" }).where(eq(user.id, f.actors.partner.userId));
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const made = await createStep(f.actors.buyer.userId, f.searchId, { title: "Review professional work", reason: "Ask before completing", ownerRole: "lender", domain: "financing" });
    expect(made.ok).toBe(true);
    if (!made.ok) throw new Error(made.code);
    expect(await transitionStep(f.actors.buyer.userId, f.searchId, made.stepId, "start", { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    expect(await transitionStep(f.actors.partner.userId, f.searchId, made.stepId, "complete", { mutationId: crypto.randomUUID(), note: "Confirmed personally" })).toMatchObject({ ok: true });
    const read = await api();
    const detail = await read.readPlanStepApi(f.actors.buyer.userId, f.searchId, made.stepId);
    expect(detail).toMatchObject({ ok: true, viewer: { name: "CaseyCanary", role: "buyer" },
      completion: { ownerLabel: "Lender", completed: { actor: "Member" }, history: [{ actor: "CaseyCanary" }, { actor: "Member", note: "Confirmed personally" }] } });
    const wire = JSON.stringify(detail);
    expect(wire).not.toMatch(/PRIVATE_PARTNER_LOCAL|@|assignedUserId|contextKey|semanticKey|addressKey|countingConvention|actorUserId|createdByUserId|parentEventId|"payload"/);
    const root = await read.readPlanApi(f.actors.buyer.userId, f.searchId);
    expect(root).toMatchObject({ ok: true, mode: "stored", viewer: { name: "CaseyCanary" }, review: { state: "available" } });
  });

  it("keeps agent and other-home previews free of stored identities and preserves distinct full public text", async () => {
    await resetApp();
    const f = await changesFixture(), pack = reviewPack();
    const fullText = "Full public rule text distinct from its title and reason. This complete public explanation must remain visible after the short Step title ends, including its final sentence.";
    pack.rules[0] = { ...pack.rules[0], statement: fullText, effect: { kind: "task", label: "Short public title", requiredDocumentCode: null } };
    f.setPack(pack);
    const read = await api();
    const preview = await read.readPlanApi(f.people.agent, f.search.id);
    expect(preview).toMatchObject({ ok: true, mode: "preview", viewer: { role: "realtor" }, actions: [] });
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    const publicRow = preview.preview.steps.find(row => row.source.pin?.ruleId === "PA.plan.review");
    expect(publicRow?.fullText).toBe(fullText);
    expect(publicRow?.title).not.toBe(fullText);
    expect(publicRow?.reason).not.toBe(fullText);
    expect(JSON.stringify(preview)).not.toMatch(/stepId|expectedVersion|contextKey|inputHash|completion|history|"groups"|"counts"|"review"/);
    for (const row of [...preview.preview.steps, ...preview.preview.later]) expect(Object.hasOwn(row, "id")).toBe(false);
    expect(await read.readPlanStepApi(f.people.agent, f.search.id, f.step.id)).toEqual({ ok: false, code: "not_found" });
    const changes = await review.readPlanChanges(f.people.buyer, f.search.id);
    expect(changes.ok).toBe(true);
    if (!changes.ok) throw new Error(changes.code);
    const pending = changes.changes.find(row => row.stepId === f.step.id)!;
    const replaced = await review.reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { mutationId: crypto.randomUUID(), choice: "replace", expectedReviewHash: pending.expectedReviewHash });
    expect(replaced).toMatchObject({ ok: true });
    if (!replaced.ok || !replaced.successorStepId) throw new Error("Expected successor");
    const detail = await read.readPlanStepApi(f.people.buyer, f.search.id, replaced.successorStepId);
    expect(detail).toMatchObject({ ok: true, row: { fullText } });
  });

  it("preserves passive legacy reads without Plan provisioning, provider work or ledger mutations", async () => {
    const f = await apiFixture();
    await f.db.delete(plans).where(eq(plans.searchId, f.searchId));
    const before = await writeLedger(f.db), fetch = vi.spyOn(globalThis, "fetch");
    const read = await api();
    for (let i = 0; i < 2; i++) expect(await read.readPlanApi(f.actors.buyer.userId, f.searchId)).toMatchObject({ ok: true, mode: "preview" });
    expect(await writeLedger(f.db)).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses current flags and scope for final admission after a supplementary read revokes authority", async () => {
    const f = await apiFixture();
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const actual = review.readPlanChanges;
    vi.spyOn(review, "readPlanChanges").mockImplementationOnce(async (...args) => {
      const result = await actual(...args);
      await f.db.execute(sql`update memberships set role='realtor' where search_id=${f.searchId}::uuid and user_id=${f.actors.partner.userId}`);
      return result;
    });
    const read = await api();
    expect(await read.readPlanApi(f.actors.partner.userId, f.searchId)).toEqual({ ok: false, code: "not_found" });
  });

  it("marks Plan navigation current and keeps native wire data valid for forward-compatible client schemas", async () => {
    const f = await apiFixture(), read = await api();
    const data = await read.readPlanApi(f.actors.buyer.userId, f.searchId);
    expect(data.ok).toBe(true);
    if (!data.ok) throw new Error(data.code);
    expect(data.nav.filter(row => row.current).map(row => row.key)).toEqual(["plan"]);
    const { planResponseSchema } = await import("../../lib/api/v1/plan-view-schema");
    expect(planResponseSchema.safeParse({ ok: true, data }).success).toBe(true);
    const future = planResponseSchema.parse({ ok: true, data: { ...data, futurePrivate: "ignored", actions: [...data.actions, { key: "future-action", href: "/future" }] } });
    expect(future).toMatchObject({ ok: true, data: { actions: data.actions } });
  });

  it("returns no Step snapshot after membership is removed while its reminder metadata is read", async () => {
    const f = await apiFixture();
    const made = await createStep(f.actors.buyer.userId, f.searchId, { title: "Scoped read", reason: "No stale grant", ownerRole: "buyer", domain: "general" });
    if (!made.ok) throw new Error(made.code);
    const actual = reminders.readStepReminderNotice;
    vi.spyOn(reminders, "readStepReminderNotice").mockImplementationOnce(async (...args) => {
      const result = await actual(...args);
      await f.db.execute(sql`update memberships set removed_at=now() where search_id=${f.searchId}::uuid and user_id=${f.actors.partner.userId}`);
      return result;
    });
    const read = await api();
    expect(await read.readPlanStepApi(f.actors.partner.userId, f.searchId, made.stepId)).toEqual({ ok: false, code: "not_found" });
  });

  it("whitelists source and date presentation without leaking unavailable locators or raw calculation maps", async () => {
    const read = await api();
    const source: RuleSourceView = { kind: "document", pin: null, originalStatus: null, status: null, checkStatus: null,
      effectiveOn: null, verifiedAt: null, inputAsOf: "2026-11-12", inputAsOfZone: "UTC", available: false,
      url: "https://example.invalid/PRIVATE_SOURCE_URL", quote: "PRIVATE_QUOTE", locator: "PRIVATE_LOCATOR", warnings: ["Source unavailable"], askRole: "title" };
    expect(read.projectPlanSource(source)).toMatchObject({ available: false, url: null, quote: null, locator: null, warnings: ["Source unavailable"] });
    const date: StepDateView = { kind: "manual", on: "2026-12-10", zone: "America/New_York", cutoff: "17:00", computedUtc: "2026-12-10T22:00:00Z",
      attribution: { actor: "Daria Display", at: "2026-11-12T12:00:00Z" }, missing: [], derivation: [{ label: "Days", value: "5" }] };
    const wire = read.projectPlanDate({ ...date, rawConvention: { PRIVATE_INPUT: true } } as StepDateView);
    expect(wire).toEqual({ ...date, attribution: { actor: "Daria", at: "2026-11-12T12:00:00Z" } });
    expect(JSON.stringify(wire)).not.toContain("PRIVATE_INPUT");
  });

  it("keeps a valid stored Plan available when its optional review read fails", async () => {
    const f = await apiFixture();
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const read = await api(), before = await writeLedger(f.db);
    vi.spyOn(review, "readPlanChanges").mockRejectedValueOnce(new Error("PRIVATE_SQL_OR_INPUT"));
    const data = await read.readPlanApi(f.actors.buyer.userId, f.searchId);
    expect(data).toMatchObject({ ok: true, mode: "stored", review: { state: "unavailable", code: "server_error", href: `/s/${f.searchId}/plan` } });
    expect(JSON.stringify(data)).not.toContain("PRIVATE_SQL_OR_INPUT");
    expect(await writeLedger(f.db)).toEqual(before);
  });

  it("rejects an old selected-home snapshot when the home is removed during the supplementary review read", async () => {
    const f = await apiFixture();
    const [home] = await f.db.select().from(homes).where(eq(homes.id, f.homeId));
    expect(await usePlanHome(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
    const actual = review.readPlanChanges;
    vi.spyOn(review, "readPlanChanges").mockImplementationOnce(async (...args) => {
      const result = await actual(...args);
      await f.db.delete(homes).where(eq(homes.id, home.id));
      return result;
    });
    const read = await api();
    expect(await read.readPlanApi(f.actors.buyer.userId, f.searchId)).toEqual({ ok: false, code: "not_found" });
  });

  it("preserves an explicit no-home selection in web guide and intake handoffs despite an active home", async () => {
    const f = await apiFixture();
    const read = await api();
    expect(await read.readPlanApi(f.actors.buyer.userId, f.searchId)).toMatchObject({ ok: true, actions: [
      { key: "intake", href: `/s/${f.searchId}/plan/intake` }, { key: "build", href: `/s/${f.searchId}/plan` },
    ] });
    expect(await read.readPlanApi(f.actors.buyer.userId, f.searchId, null)).toMatchObject({ ok: true, actions: [
      { key: "intake", href: `/s/${f.searchId}/plan/intake?homeId=` }, { key: "build", href: `/s/${f.searchId}/plan?homeId=` },
    ] });
    const [home] = await f.db.select().from(homes).where(eq(homes.id, f.homeId));
    expect(await usePlanHome(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
    const selected = await read.readPlanApi(f.actors.buyer.userId, f.searchId);
    expect(selected).toMatchObject({ ok: true, mode: "stored", context: { id: home.id } });
    const empty = await read.readPlanApi(f.actors.buyer.userId, f.searchId, null);
    expect(empty).toMatchObject({ ok: true, mode: "preview", context: null });
    if (!empty.ok || empty.mode !== "preview") throw new Error("Expected explicit no-home preview");
    const guide = empty.preview.steps.find(row => row.guide)?.guide;
    expect(guide?.href).toBe(`/s/${f.searchId}/plan?homeId=`);
    expect(empty.actions).toEqual([{ key: "intake", href: `/s/${f.searchId}/plan/intake?homeId=` }]);
    const agentEmpty = await read.readPlanApi(f.actors.realtor.userId, f.searchId, null);
    expect(agentEmpty.ok && agentEmpty.mode === "preview" && agentEmpty.preview.steps.find(row => row.guide)?.guide?.href).toBe(`/s/${f.searchId}/plan?homeId=`);
  });

  it("shortens actual assigned names in stored Later work without shortening public preview role labels", async () => {
    await resetApp();
    const f = await changesFixture();
    await f.db.update(user).set({ name: "CaseyCanary PrivateSurname" }).where(eq(user.id, f.people.buyer));
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { title: "Stored Later work", ownerRole: "buyer", assignedUserId: f.people.buyer })).toMatchObject({ ok: true });
    // Generation deliberately does not materialize later phases. This existing
    // generated origin exercises the reader's supported stored post-close path.
    await f.db.update(planStepOrigins).set({ phase: "post_close" }).where(eq(planStepOrigins.stepId, f.step.id));
    f.setPack({ ...f.pack(), rules: f.pack().rules.map(rule => ({ ...rule, phase: "post_close" as const })) });
    const read = await api();
    const stored = await read.readPlanApi(f.people.buyer, f.search.id);
    expect(stored).toMatchObject({ ok: true, mode: "stored" });
    if (!stored.ok || stored.mode !== "stored") throw new Error("Expected stored Plan");
    expect(stored.groups.later.find(row => row.title === "Stored Later work")?.ownerLabel).toBe("CaseyCanary");
    expect(JSON.stringify(stored)).not.toContain("PrivateSurname");
    const preview = await read.readPlanApi(f.people.agent, f.search.id);
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    expect(preview.preview.later.find(row => row.source.pin?.ruleId === "PA.plan.review")?.ownerLabel).toBe("Buyer's agent");
    expect(JSON.stringify(preview)).not.toContain("PrivateSurname");
  });

  it("retains absent public phase on manual Plan and Deal Steps in raw root/detail data and client schemas", async () => {
    const f = await apiFixture();
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const deal = await createDeal(f.actors.buyer.userId, f.searchId, { homeId: f.homeId, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const made = [];
    for (const dealId of [null, deal.dealId]) {
      const step = await createStep(f.actors.buyer.userId, f.searchId, { title: "Manual work without a phase", reason: "Keep public metadata honest", ownerRole: "buyer", domain: "general", dealId });
      if (!step.ok) throw new Error(step.code);
      made.push(step.stepId);
    }
    const read = await api(), root = await read.readPlanApi(f.actors.buyer.userId, f.searchId);
    if (!root.ok || root.mode !== "stored") throw new Error("Expected stored Plan");
    const schemas = await import("../../lib/api/v1/plan-view-schema");
    for (const id of made) {
      expect(root.groups.open.find(row => row.id === id)?.phase).toBeNull();
      const detail = await read.readPlanStepApi(f.actors.buyer.userId, f.searchId, id);
      expect(detail).toMatchObject({ ok: true, row: { phase: null } });
      expect(schemas.planStepResponseSchema.safeParse({ ok: true, data: detail }).success).toBe(true);
    }
    expect(schemas.planResponseSchema.safeParse({ ok: true, data: root }).success).toBe(true);
  });
});
