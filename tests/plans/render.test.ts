import { beforeEach, describe, expect, it } from "vitest";
import { requirePlanAccess, listAccessibleSteps, listAccessibleDocuments } from "@/lib/authz";
import { planEvents, plans } from "@/lib/db/schema";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

describe("docs/specs/plan.md — read-only CORE render mode", () => {
  beforeEach(resetApp);
  it("authorizes a legacy Plan preview without provisioning on repeated render/prefetch", async () => {
    const f = await commandFixture();
    for (let i = 0; i < 2; i++) {
      expect(await requirePlanAccess(f.people.partner, f.search.id, { mode: "render" })).toMatchObject({ ok: true, plan: null });
      expect(await listAccessibleSteps(f.people.agent, f.search.id, null, { mode: "render" })).toMatchObject({ ok: true, steps: [] });
    }
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
    expect(await requirePlanAccess(f.people.family, f.search.id, { mode: "render" })).toEqual({ ok: false, code: "not_found" });
  });
  it.each(["buyer", "partner", "agent"] as const)("returns no documents for a legacy search rendered by %s without provisioning", async role => {
    const f = await commandFixture();
    for (let i = 0; i < 2; i++) {
      expect(await listAccessibleDocuments(f.people[role], f.search.id, null, { mode: "render" })).toEqual({ ok: true, documents: [] });
    }
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
  it.each(["family", "other"] as const)("denies legacy-search document rendering to %s without provisioning", async role => {
    const f = await commandFixture();
    expect(await listAccessibleDocuments(f.people[role], f.search.id, null, { mode: "render" })).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
});

describe("docs/specs/plan.md — stale access remains denied without render repairs", () => {
  beforeEach(resetApp);
  it("never reconciles a stale participant or clears assignments during a render", async () => {
    const { sql } = await import("drizzle-orm");
    const { createDeal } = await import("@/lib/deals/commands");
    const { participants, memberships, steps } = await import("@/lib/db/schema");
    const { requireDealAccess } = await import("@/lib/authz");
    const f = await commandFixture();
    const created = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    expect(created).toMatchObject({ ok: true });
    if (!created.ok) throw new Error(created.code);
    const { createStep } = await import("@/lib/steps/commands");
    expect(await createStep(f.people.buyer, f.search.id, { dealId: created.dealId, title: "Agent work", reason: "Verify", domain: "general", ownerRole: "agent", assignedUserId: f.people.agent })).toMatchObject({ ok: true });
    await f.db.execute(sql`alter table memberships disable trigger memberships_deal_access_revoke`);
    try {
      await f.db.update(memberships).set({ removedAt: new Date() }).where(sql`${memberships.searchId}=${f.search.id} and ${memberships.userId}=${f.people.agent}`);
    } finally { await f.db.execute(sql`alter table memberships enable trigger memberships_deal_access_revoke`); }
    const before = await f.db.select().from(participants);
    const stepsBefore = await f.db.select().from(steps);
    expect(await requireDealAccess(f.people.agent, f.search.id, created.dealId, { mode: "render" })).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(participants)).toEqual(before);
    expect(await f.db.select().from(steps)).toEqual(stepsBefore);
  });
});
