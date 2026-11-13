import { beforeEach, describe, expect, it } from "vitest";
import { createDeal, enrollFromVerifiedInvite } from "@/lib/deals/commands";
import { generatePlan, readPlanPreview } from "@/lib/plans/generation";
import { saveIntake, usePlanHome as selectPlanHome } from "@/lib/plans/intake";
import { addressKey } from "@/lib/jurisdictions/model";
import { homes, memberships, participants, planEvents, plans, searches, steps } from "@/lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const mutation = () => ({ mutationId: crypto.randomUUID() });
describe("docs/specs/plan.md — professional and foreign-home generation access", () => {
  beforeEach(resetApp);
  it("denies an enrolled lender and light-role participant without mutating Plan data", async () => {
    const f = await commandFixture();
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    for (const role of ["lender", "title"] as const) expect(await enrollFromVerifiedInvite(f.people[role], f.search.id, { dealId: deal.dealId, role, invitedByUserId: f.people.buyer })).toMatchObject({ ok: true });
    const before = { plans: await f.db.select().from(plans), participants: await f.db.select().from(participants) };
    for (const role of ["lender", "title"] as const) {
      const actor = f.people[role];
      expect(await generatePlan(actor, f.search.id, mutation())).toEqual({ ok: false, code: "not_found" });
      expect(await saveIntake(actor, f.search.id, { ...mutation(), answers: { "household.homeToSell": true } })).toEqual({ ok: false, code: "not_found" });
      expect(await selectPlanHome(actor, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).toEqual({ ok: false, code: "not_found" });
      expect(await readPlanPreview(actor, f.search.id)).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(plans)).toEqual(before.plans);
    expect(await f.db.select().from(participants)).toEqual(before.participants);
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
  it("rejects a real home from another search in both action and preview", async () => {
    const f = await commandFixture();
    const [other] = await f.db.insert(searches).values({ ownerUserId: f.people.other, name: "Other search" }).returning();
    await f.db.insert(memberships).values({ searchId: other.id, userId: f.people.other, role: "buyer" });
    const [home] = await f.db.insert(homes).values({ searchId: other.id, source: "other", sourceUrl: "https://example.com/other", canonicalUrl: "https://example.com/other", savedByUserId: f.people.other, addressLine: "Other home" }).returning();
    expect(await selectPlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) })).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanPreview(f.people.partner, f.search.id, home.id)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
});
