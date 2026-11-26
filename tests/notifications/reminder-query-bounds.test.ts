vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { homes, notificationPreferences, planEvents, plans, steps } from "../../lib/db/schema";
import { planContext } from "../../lib/deals/context";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import * as dates from "../../lib/notifications/reminder-dates";
import * as reminders from "../../lib/notifications/reminders";
import { getReminderView } from "../../lib/notifications/reminder-view";
import { generationEvidence } from "../../lib/plans/evidence";
import { emptyIntake } from "../../lib/plans/model";
import type { DomainTx } from "../../lib/plans/commands";
import { period } from "../fixtures/state-packs/builders";
import { reviewPack } from "../plans/changes-fixtures";
import { resetApp } from "../helpers/db";
import { datedReminderFixture, emptyDateDerivation } from "./reminder-fixtures";

type Fixture = Awaited<ReturnType<typeof datedReminderFixture>>;
const now = new Date("2026-11-25T12:00:00Z");
const calendarDay = (on: string, days: number) => new Date(Date.parse(`${on}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
let original: AppDatabase;
let mailer: Awaited<ReturnType<typeof resetApp>>["mailer"];
async function measured<T>(work: (db: AppDatabase) => Promise<T>) {
  const statements: { query: string; params: unknown[] }[] = [];
  const logged = drizzle((original as unknown as { $client: PGlite }).$client, { schema, logger: { logQuery(query, params) { statements.push({ query, params }); } } }) as unknown as AppDatabase;
  setTestDb(logged);
  try { return { result: await work(logged), statements }; }
  finally { setTestDb(original); }
}
async function prefId(f: Fixture) {
  const [pref] = await original.select().from(notificationPreferences).where(eq(notificationPreferences.userId, f.owner.id));
  return pref.id;
}
async function readGroup(f: Fixture) {
  const id = await prefId(f);
  return measured(db => db.transaction(tx => reminders.readReminderGroup(tx, id, now)));
}
const readView = (f: Fixture) => measured(() => getReminderView(f.owner.id, f.searchId, { now }));
async function addSteps(f: Fixture, count: number, dueOn: string | null) {
  const rows = await original.insert(steps).values(Array.from({ length: count }, (_, i) => ({ planId: f.plan.id, title: `PRIVATE-BOUNDED-STEP-${i}`, reason: "PRIVATE-REASON", domain: "general", ownerRole: "buyer", sourceKind: "manual", dueOn }))).returning();
  if (dueOn) await original.insert(planEvents).values(rows.map(step => ({ planId: f.plan.id, stepId: step.id, actorUserId: f.owner.id, actorRole: "buyer", event: "step.date_changed" as const, createdAt: new Date(now.getTime() - 1), payload: { contextKey: "household", semanticKey: "manual", fields: ["dueOn"], newDate: dueOn, newDerivation: emptyDateDerivation } })));
  return rows;
}
function boundedSql(statements: { query: string; params: unknown[] }[]) {
  const { from, to } = reminders.reminderDateWindow(now);
  const candidate = statements.find(statement => /\bfrom\s+"steps"/i.test(statement.query) && /due_on/i.test(statement.query) && statement.params.includes(from) && statement.params.includes(to));
  expect(candidate, "candidate read must bind the lead-derived date window in SQL").toBeDefined();
  expect(candidate!.query).toMatch(/due_on"\s+is\s+not\s+null/i);
  expect(candidate!.query).toMatch(/due_on"\s*>=/i);
  expect(candidate!.query).toMatch(/due_on"\s*<=/i);
}

describe("docs/specs/notifications.md — SQL candidate bounds and batched reminder reads", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const app = await resetApp(); original = app.db; mailer = app.mailer;
  });
  afterEach(() => { setTestDb(original); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("derives inclusive candidate bounds from reminder leads with one calendar day on each side of UTC today", () => {
    expect(dates.REMINDER_LEADS).toEqual([0, 1, 3]);
    for (const at of ["2026-11-25T00:00:00Z", "2026-11-25T23:59:59.999Z", "2026-11-26T00:00:00Z", "2026-12-31T23:59:59Z"]) {
      const today = at.slice(0, 10);
      expect(reminders.reminderDateWindow(new Date(at))).toEqual({ from: calendarDay(today, Math.min(...dates.REMINDER_LEADS) - 1), to: calendarDay(today, Math.max(...dates.REMINDER_LEADS) + 1) });
    }
  });

  it("40 undated open Steps add zero queries to an empty reminder subscription scan", async () => {
    const f = await datedReminderFixture(1);
    await original.delete(steps).where(eq(steps.id, f.steps[0].id));
    const baseline = await readGroup(f);
    expect(baseline.result).toBeNull();
    await addSteps(f, 40, null);
    const expanded = await readGroup(f);
    expect(expanded.result).toBeNull();
    expect(expanded.statements).toHaveLength(baseline.statements.length);
    expect(mailer.sent).toEqual([]);
  });

  it("40 far dated Steps add zero queries while retaining the eligible Step and SQL window", async () => {
    const f = await datedReminderFixture(1);
    const baseline = await readGroup(f);
    expect(baseline.result?.opportunities).toHaveLength(1);
    await addSteps(f, 20, "2000-01-01"); await addSteps(f, 20, "2040-01-01");
    const expanded = await readGroup(f);
    expect(expanded.result?.opportunities.map(row => row.stepId)).toEqual([f.steps[0].id]);
    expect.soft(expanded.statements).toHaveLength(baseline.statements.length);
    boundedSql(expanded.statements);
  });

  it("one versus 40 eligible Steps uses a constant number of group queries, at most 45", async () => {
    const f = await datedReminderFixture(1);
    const baseline = await readGroup(f);
    expect(baseline.result?.opportunities).toHaveLength(1);
    await addSteps(f, 39, "2026-11-25");
    const expanded = await readGroup(f);
    expect(expanded.result?.opportunities).toHaveLength(40);
    expect.soft(expanded.statements).toHaveLength(baseline.statements.length);
    expect(expanded.statements.length).toBeLessThanOrEqual(45);
    expect(mailer.sent).toEqual([]);
  });

  it("one versus 40 eligible Steps uses a constant number of preference-view queries, at most 45", async () => {
    const f = await datedReminderFixture(1);
    const baseline = await readView(f);
    expect(baseline.result?.steps).toHaveLength(1);
    await addSteps(f, 39, "2026-11-25");
    const expanded = await readView(f);
    expect(expanded.result?.steps).toHaveLength(40);
    expect.soft(expanded.statements).toHaveLength(baseline.statements.length);
    expect(expanded.statements.length).toBeLessThanOrEqual(45);
    expect(JSON.stringify(expanded.result)).not.toContain("PRIVATE-REASON");
    expect(mailer.sent).toEqual([]);
  });

  it("undated and far dated Steps add zero preference-view queries and no hidden rows", async () => {
    const f = await datedReminderFixture(1);
    const baseline = await readView(f);
    await addSteps(f, 40, null);
    await addSteps(f, 20, "2000-01-01"); await addSteps(f, 20, "2040-01-01");
    const expanded = await readView(f);
    expect.soft(expanded.result?.steps.map(row => row.id)).toEqual([f.steps[0].id]);
    expect.soft(expanded.statements).toHaveLength(baseline.statements.length);
    boundedSql(expanded.statements);
  });

  it("batch date context reads current home and RULES evidence once for 40 Steps", async () => {
    const f = await datedReminderFixture(1);
    const extra = await addSteps(f, 39, "2026-11-25");
    const [initial] = await original.insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://example.com/batched-home", canonicalUrl: "https://example.com/batched-home", savedByUserId: f.owner.id, addressLine: "1 Fixture St", state: "PA", city: "Philadelphia", zip: "19107" }).returning();
    const [home] = await original.update(homes).set({ jurisdictionAddressKey: addressKey(initial), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() } }).where(eq(homes.id, initial.id)).returning();
    const intake = emptyIntake(); intake.contextHomeId = home.id;
    await original.update(plans).set({ facts: { intake } }).where(eq(plans.id, f.plan.id));
    const ctx = await original.transaction(tx => planContext(tx, f.owner.id, f.searchId, undefined, Object.assign(new Set<string>(), { render: true })));
    if (!ctx.ok) throw new Error("fixture context");
    const pack = reviewPack();
    const evidence = vi.spyOn(generationEvidence, "load").mockResolvedValue({ packs: [pack], checks: [] });
    const first = await measured(db => db.transaction(tx => dates.readReminderDateContexts(tx, ctx, f.steps)));
    expect(first.result.get(f.steps[0].id)).toEqual({ zone: "America/New_York", cutoff: null, timed: false, missing: false });
    evidence.mockClear();
    const timed = { ...extra[0], countingConvention: { schemaVersion: 1, period: { ...period(), cutoff: "17:00:00" }, inputs: {}, absoluteDate: null, propertyZone: "America/New_York", computedUtc: "2026-11-25T22:00:00Z" } };
    const values = [f.steps[0], timed, ...extra.slice(1)];
    const expanded = await measured(db => db.transaction(tx => dates.readReminderDateContexts(tx as DomainTx, ctx, values)));
    expect(expanded.result.size).toBe(40);
    expect(expanded.result.get(timed.id)).toEqual({ zone: "America/New_York", cutoff: new Date("2026-11-25T22:00:00Z"), timed: true, missing: false });
    expect(expanded.statements).toHaveLength(first.statements.length);
    expect(expanded.statements.filter(statement => /\bfrom\s+"homes"/i.test(statement.query))).toHaveLength(1);
    expect(evidence).toHaveBeenCalledTimes(1);
  });
});
