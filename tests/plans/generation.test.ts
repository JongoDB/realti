import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as intake from "@/lib/plans/intake";
import { transitionStep } from "@/lib/steps/commands";
import { homes, plans, steps } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

const mutation = () => ({ mutationId: crypto.randomUUID() });
describe("docs/specs/plan.md — generation (RLT-45a)", () => {
  beforeEach(resetApp);
  it("A → B → A reuses Steps and preserves A completion", async () => {
    const f = await commandFixture();
    const [b] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/b", canonicalUrl: "https://example.com/b", savedByUserId: f.people.buyer, addressLine: "2 Main St" }).returning();
    for (const home of [f.home, b]) await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, home.id));
    const use = (home: typeof f.home) => intake.usePlanHome(f.people.partner, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) });
    expect(await use(f.home)).toMatchObject({ ok: true });
    const a = await f.db.select().from(steps);
    expect(a.length).toBeGreaterThan(4);
    const gap = a.find(step => step.title === "Local rule not on file: ask your title company.")!;
    expect(gap).toBeDefined();
    expect(await transitionStep(f.people.partner, f.search.id, gap.id, "complete")).toMatchObject({ ok: true });
    const completed = (await f.db.select().from(steps).where(eq(steps.id, gap.id)))[0];
    expect(await use(b)).toMatchObject({ ok: true });
    const bRows = await f.db.select().from(steps);
    expect(bRows.length).toBeGreaterThan(a.length);
    expect(await use(f.home)).toMatchObject({ ok: true });
    expect(await f.db.select().from(steps)).toEqual(bRows);
    expect((await f.db.select().from(steps).where(eq(steps.id, gap.id)))[0]).toEqual(completed);
    expect((await f.db.select().from(plans))[0].facts.intake?.contextHomeId).toBe(f.home.id);
  });
});

describe("docs/specs/plan.md — explicit sync, preservation and request safety", () => {
  beforeEach(resetApp);
  it("retry and repeated refresh create no duplicates or no-op events, and preserve household edits", async () => {
    const { generatePlan } = await import("@/lib/plans/generation");
    const f = await commandFixture();
    const input = { ...mutation(), expectedRevision: 0 };
    const result = await generatePlan(f.people.buyer, f.search.id, input);
    expect(result).toEqual({ ok: true, revision: 0 });
    const rows = await f.db.select().from(steps);
    const { planEvents, planStepOrigins } = await import("@/lib/db/schema");
    const events = await f.db.select().from(planEvents);
    expect(events).toHaveLength(1);
    expect(await generatePlan(f.people.partner, f.search.id, { ...input, expectedRevision: 999 })).toEqual(result);
    await f.db.update(steps).set({ title: "Household wording", ownerRole: "partner", assignedUserId: f.people.partner }).where(eq(steps.id, rows[0].id));
    const edited = await f.db.select().from(steps);
    const origins = await f.db.select().from(planStepOrigins);
    expect(await generatePlan(f.people.partner, f.search.id, mutation())).toEqual(result);
    expect(await f.db.select().from(steps)).toEqual(edited);
    expect(await f.db.select().from(planStepOrigins)).toEqual(origins);
    expect(await f.db.select().from(planEvents)).toEqual(events);
    for (const row of rows) expect(row).toMatchObject({ dueOn: null, countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null, assignedUserId: null });
  });
  it("intake synchronizes only the displayed context and links generation events to its fact event", async () => {
    const { planEvents, planStepOrigins } = await import("@/lib/db/schema");
    const f = await commandFixture();
    const { generatePlan } = await import("@/lib/plans/generation");
    await generatePlan(f.people.buyer, f.search.id, mutation());
    const input = { ...mutation(), answers: { "household.financing": "conventional" } };
    expect(await intake.saveIntake(f.people.buyer, f.search.id, input)).toEqual({ ok: true, revision: 1 });
    const events = await f.db.select().from(planEvents);
    const parent = events.find(row => row.mutationId === input.mutationId)!;
    const child = events.find(row => row.parentEventId === parent.id)!;
    expect(child.createdAt.getTime()).toBeGreaterThanOrEqual(parent.createdAt.getTime());
    expect(events.filter(row => row.parentEventId === parent.id)).toEqual([expect.objectContaining({ parentEventId: parent.id, mutationId: null })]);
    const origins = await f.db.select().from(planStepOrigins);
    expect(origins.find(row => row.semanticKey === "preapproval")).toMatchObject({ contextKey: "household", originKind: "national" });
    expect(await intake.saveIntake(f.people.partner, f.search.id, input)).toEqual({ ok: true, revision: 1 });
    expect(await f.db.select().from(planEvents)).toEqual(events);
  });
  it("an agent’s direct generation or intake action cannot provision a legacy Plan", async () => {
    const { generatePlan } = await import("@/lib/plans/generation");
    const f = await commandFixture();
    expect(await generatePlan(f.people.agent, f.search.id, mutation())).toEqual({ ok: false, code: "forbidden" });
    expect(await intake.usePlanHome(f.people.agent, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).toEqual({ ok: false, code: "forbidden" });
    expect(await intake.saveIntake(f.people.agent, f.search.id, { ...mutation(), answers: {} })).toEqual({ ok: false, code: "forbidden" });
    expect(await f.db.select().from(plans)).toEqual([]);
  });
  it("generation and context changes reject non-household actors and stale addresses", async () => {
    const { generatePlan } = await import("@/lib/plans/generation");
    const f = await commandFixture();
    const context = { ...mutation(), homeId: f.home.id, addressKey: "a".repeat(64) };
    expect(await intake.usePlanHome(f.people.partner, f.search.id, context)).toEqual({ ok: false, code: "stale_context" });
    for (const [actor, code] of [[null, "unauthenticated"], [f.people.agent, "forbidden"], [f.people.family, "not_found"], [f.people.other, "not_found"]] as const) {
      expect(await generatePlan(actor, f.search.id, mutation())).toEqual({ ok: false, code });
      expect(await intake.usePlanHome(actor, f.search.id, context)).toEqual({ ok: false, code });
    }
    expect(await f.db.select().from(steps)).toEqual([]);
  });
  it("default preview follows the active Deal home while an explicit other-home preview stays read-only", async () => {
    const { readPlanPreview } = await import("@/lib/plans/generation");
    const { createDeal } = await import("@/lib/deals/commands");
    const f = await commandFixture();
    await intake.usePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) });
    const [b] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/active", canonicalUrl: "https://example.com/active", savedByUserId: f.people.buyer, addressLine: "Active home" }).returning();
    expect(await createDeal(f.people.buyer, f.search.id, { homeId: b.id, effectiveOn: "2026-11-01" })).toMatchObject({ ok: true });
    expect(await readPlanPreview(f.people.partner, f.search.id)).toMatchObject({ ok: true, context: { id: b.id } });
    const before = await f.db.select().from(plans);
    expect(await readPlanPreview(f.people.partner, f.search.id, f.home.id)).toMatchObject({ ok: true, context: { id: f.home.id } });
    expect(await f.db.select().from(plans)).toEqual(before);
  });
  it("preview has no identities, raw answers or mutations for household and agent", async () => {
    const { readPlanPreview } = await import("@/lib/plans/generation");
    const { planEvents, planStepOrigins } = await import("@/lib/db/schema");
    const f = await commandFixture();
    for (const actor of [f.people.buyer, f.people.agent]) {
      const preview = await readPlanPreview(actor, f.search.id, f.home.id);
      expect(preview).toMatchObject({ ok: true, steps: expect.any(Array) });
      expect(JSON.stringify(preview)).not.toMatch(/stepId|semanticKey|inputHash|recordedByUserId|targetMoveOn|inputReferences/);
    }
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planStepOrigins)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
    expect(await readPlanPreview(f.people.family, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanPreview(f.people.agent, f.search.id, crypto.randomUUID())).toEqual({ ok: false, code: "not_found" });
  });
});

describe("docs/specs/plan.md — generation transaction", () => {
  beforeEach(resetApp);
  it("failed origin insertion rolls back context, fact revision, Steps and events together", async () => {
    const { sql } = await import("drizzle-orm");
    const { planEvents } = await import("@/lib/db/schema");
    const f = await commandFixture();
    await f.db.execute(sql`create function fail_plan_origin() returns trigger language plpgsql as $$ begin raise exception 'local origin failure'; end $$`);
    await f.db.execute(sql`create trigger fail_plan_origin before insert on plan_step_origins for each row execute function fail_plan_origin()`);
    try {
      await expect(intake.usePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).rejects.toThrow();
      expect(await f.db.select().from(plans)).toEqual([]);
      expect(await f.db.select().from(steps)).toEqual([]);
      expect(await f.db.select().from(planEvents)).toEqual([]);
    } finally {
      await f.db.execute(sql`drop trigger fail_plan_origin on plan_step_origins`);
      await f.db.execute(sql`drop function fail_plan_origin()`);
    }
  });
});
