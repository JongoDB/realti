import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { deals, memberships, participants, planEvents, plans, searches, steps } from "../../lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { insertUser, resetApp } from "../helpers/db";

type HistoryResult = { ok: true; events: (typeof planEvents.$inferSelect)[] } | { ok: false; code: string };
async function historyReader() {
  // An absent implementation must fail an assertion, rather than import parsing.
  const modulePath = "../../lib/plans/history";
  const history: Record<string, unknown> = await import(modulePath).catch(() => ({}));
  expect(history.readPlanHistory, "household history reader is exported").toBeTypeOf("function");
  return history.readPlanHistory as (actor: string | null, searchId: string) => Promise<HistoryResult>;
}
const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const payload = { contextKey: "household", semanticKey: "intake", revision: 1 };

describe("docs/specs/plan.md — household-only Plan event history", () => {
  beforeEach(resetApp);

  it("orders parents before lower-ID children at the same timestamp and keeps every other tie stable", async () => {
    const readPlanHistory = await historyReader();
    const f = await commandFixture();
    const [plan] = await f.db.insert(plans).values({ searchId: f.search.id }).returning();
    const sameTime = new Date("2026-11-01T12:00:00Z");
    const base = { planId: plan.id, actorUserId: f.people.partner, actorRole: "partner", event: "plan.facts_saved" as const, payload, createdAt: sameTime };
    await f.db.insert(planEvents).values([
      { ...base, id: eventId(40), mutationId: crypto.randomUUID() },
      { ...base, id: eventId(20), mutationId: crypto.randomUUID() },
      { ...base, id: eventId(30) },
      { ...base, id: eventId(90), createdAt: new Date("2026-11-01T11:00:00Z") },
      { ...base, id: eventId(0), createdAt: new Date("2026-11-01T13:00:00Z") },
    ]);
    await f.db.insert(planEvents).values([
      { ...base, id: eventId(3), parentEventId: eventId(40), event: "plan.context_changed" },
      { ...base, id: eventId(2), parentEventId: eventId(20), event: "plan.context_changed" },
      { ...base, id: eventId(1), parentEventId: eventId(20), event: "plan.context_changed" },
    ]);
    const [otherSearch] = await f.db.insert(searches).values({ ownerUserId: f.people.family, name: "Other household" }).returning();
    await f.db.insert(memberships).values({ searchId: otherSearch.id, userId: f.people.buyer, role: "partner" });
    const [otherPlan] = await f.db.insert(plans).values({ searchId: otherSearch.id }).returning();
    await f.db.insert(planEvents).values({ ...base, planId: otherPlan.id, payload: { ...payload, note: "Other search private history" } });
    const eventsBefore = await f.db.select().from(planEvents);
    const planBefore = await f.db.select().from(plans);
    for (const actor of [f.people.buyer, f.people.partner]) {
      const result = await readPlanHistory(actor, f.search.id);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.code);
      expect(result.events.map(event => event.id)).toEqual([90, 20, 1, 2, 30, 40, 3, 0].map(eventId));
      expect(result.events[1]).toMatchObject({ actorUserId: f.people.partner, actorRole: "partner", actorErased: false, payload, createdAt: sameTime });
      expect(await readPlanHistory(actor, f.search.id)).toEqual(result);
    }
    expect(await f.db.select().from(planEvents)).toEqual(eventsBefore);
    expect(await f.db.select().from(plans)).toEqual(planBefore);
  });

  it("returns empty history for a legacy search without provisioning a Plan or reconciling participants", async () => {
    const readPlanHistory = await historyReader();
    const f = await commandFixture();
    const membersBefore = await f.db.select().from(memberships);
    for (const actor of [f.people.buyer, f.people.partner]) {
      expect(await readPlanHistory(actor, f.search.id)).toEqual({ ok: true, events: [] });
    }
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(participants)).toEqual([]);
    expect(await f.db.select().from(memberships)).toEqual(membersBefore);
  });

  it("denies family and every active professional raw Plan history", async () => {
    const readPlanHistory = await historyReader();
    const f = await commandFixture();
    const [plan] = await f.db.insert(plans).values({ searchId: f.search.id }).returning();
    await f.db.insert(planEvents).values({ planId: plan.id, actorUserId: f.people.buyer, actorRole: "buyer", event: "plan.facts_saved", payload: { ...payload, note: "Household private history" } });
    const [deal] = await f.db.insert(deals).values({ planId: plan.id, homeId: f.home.id, homeSnapshot: { addressLine: "1 Main St", city: null, state: null, zip: null }, effectiveOn: "2026-11-01", status: "under_contract", createdByUserId: f.people.buyer }).returning();
    const [agentMembership] = await f.db.select().from(memberships).where(and(eq(memberships.searchId, f.search.id), eq(memberships.userId, f.people.agent)));
    const roles = ["agent", "lender", "title", "attorney", "inspector", "insurance"];
    await f.db.insert(participants).values(roles.map(role => ({ dealId: deal.id, userId: f.people[role], role, legacyMembershipId: role === "agent" ? agentMembership.id : null })));
    const participantsBefore = await f.db.select().from(participants);
    for (const role of ["family", ...roles]) {
      expect(await readPlanHistory(f.people[role], f.search.id)).toEqual({ ok: false, code: role === "family" || role === "agent" ? "forbidden" : "not_found" });
    }
    expect(await f.db.select().from(participants)).toEqual(participantsBefore);
    expect(await f.db.select().from(planEvents)).toHaveLength(1);
  });

  it("reauthorizes anonymous, nonmember, removed-member and invalid-search requests without writes", async () => {
    const readPlanHistory = await historyReader();
    const f = await commandFixture();
    const outsider = await insertUser("history-outsider@example.com");
    expect(await readPlanHistory(null, f.search.id)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await readPlanHistory(outsider.id, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanHistory(f.people.buyer, "invalid")).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanHistory(f.people.buyer, crypto.randomUUID())).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanHistory(f.people.partner, f.search.id)).toEqual({ ok: true, events: [] });
    await f.db.update(memberships).set({ removedAt: new Date() }).where(and(eq(memberships.searchId, f.search.id), eq(memberships.userId, f.people.partner)));
    expect(await readPlanHistory(f.people.partner, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });
});
