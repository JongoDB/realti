vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { homes, notificationRuntime, notificationWarningObservations, planEvents, plans, planStepOrigins, searches, steps } from "../../lib/db/schema";
import { readPlanScreen } from "../../lib/plans/screen";
import { resetApp } from "../helpers/db";
import { changesFixture } from "../plans/changes-fixtures";
import { createSearch } from "../../lib/searches/create-search";
import { generationEvidence } from "../../lib/plans/evidence";
import { importStatePack } from "../../lib/state-rules/packs";
import type { PGlite } from "@electric-sql/pglite";
import { addressKey } from "../../lib/jurisdictions/model";
import { readIntake } from "../../lib/plans/model";
import * as capture from "../../lib/notifications/capture";

const now = new Date("2026-11-26T12:00:00Z");
const day = (n: number) => new Date(now.getTime() + n * 86400000);
async function observer() {
  const path = "../../lib/notifications/warning-observer";
  return import(path);
}
async function active() {
  const f = await changesFixture();
  await f.db.insert(notificationRuntime).values({ id: 1 }).onConflictDoNothing();
  await f.db.execute(sql`update notification_runtime set capture_protocol=1,capture_generation=1,capture_started_at=clock_timestamp() where id=1`);
  return f;
}

describe("docs/specs/notifications.md — daily warning observer", () => {
  beforeEach(async () => { await resetApp(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("baselines all four warning kinds without journal events when mail is off", async () => {
    const { observeWarningBatch } = await observer();
    const f = await active();
    vi.stubEnv("NOTIFY_SEND_ENABLED", "false"); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "");
    const result = await observeWarningBatch({ db: f.db, now, limit: 1 });
    expect(result).toMatchObject({ plans: 1, steps: 1, changes: 0, baselineSteps: 1 });
    const rows = (await f.db.execute(sql`select warning_kind,present,capture_generation,revision from notification_warning_observations where step_id=${f.step.id} order by warning_kind`)).rows;
    expect(rows.map(row => row.warning_kind)).toEqual(["needs_recheck", "retired", "rule_updated", "source_check_overdue"]);
    expect(rows.every(row => row.present === false && row.capture_generation === 1 && Number(row.revision) === 0)).toBe(true);
    expect((await f.db.execute(sql`select id from search_changes`)).rows).toEqual([]);
    expect((await f.db.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1)))[0].lastSuccessAt).toBeNull();
  });
  it("records each observed addition and removal once, including a return to an old warning state", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await observeWarningBatch({ db: f.db, now });
    const changed = structuredClone(f.pack()); changed.rules[0].status = "needs-re-check"; f.setPack(changed);
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ changes: 1, baselineSteps: 0 });
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ plans: 0, changes: 0 });
    changed.rules[0].status = "retired";
    expect(await observeWarningBatch({ db: f.db, now: day(2) })).toMatchObject({ changes: 2 });
    changed.rules[0].status = "needs-re-check";
    expect(await observeWarningBatch({ db: f.db, now: day(3) })).toMatchObject({ changes: 2 });
    const events = (await f.db.execute(sql`select kind,warning_kind,origin_id,actor_user_id from search_changes where step_id=${f.step.id} order by occurred_at,id`)).rows;
    expect(events).toHaveLength(5);
    expect(new Set(events.map(row => row.origin_id)).size).toBe(5);
    expect(events.every(row => row.actor_user_id === null)).toBe(true);
    const row = (await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, f.step.id))).find(row => row.warningKind === "needs_recheck");
    expect(row).toMatchObject({ present: true, revision: 3, firstObservedAt: now, observedAt: day(3) });
    expect(JSON.stringify(events)).not.toContain("PRIVATE-");
  });
  it("new capture generations baseline existing warnings without replaying them", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await observeWarningBatch({ db: f.db, now });
    const changed = structuredClone(f.pack()); changed.rules[0].status = "needs-re-check"; f.setPack(changed);
    await f.db.execute(sql`update notification_runtime set capture_generation=2 where id=1`);
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ baselineSteps: 1, changes: 0 });
    expect((await f.db.execute(sql`select id from search_changes`)).rows).toEqual([]);
    const rows = await f.db.select().from(notificationWarningObservations);
    expect(rows.every(row => row.captureGeneration === 2 && row.firstObservedAt.getTime() === day(1).getTime())).toBe(true);
  });
  it("resumes unseen Plans after a bounded invocation even when no cursor is supplied next time", async () => {
    const { observeWarningBatch } = await observer(); const a = await active();
    const b = await createSearch(a.people.buyer, "Second observer Plan"); if (!b.ok) throw new Error("fixture");
    const [secondPlan] = await a.db.select().from(plans).where(eq(plans.searchId, b.searchId));
    const [secondStep] = await a.db.insert(steps).values({ planId: secondPlan.id, title: "Other public task", reason: "Follow up", domain: "general",
      ownerRole: "buyer", sourceKind: "state_rule", sourceRuleKey: a.step.sourceRuleKey, sourceRuleVersion: a.step.sourceRuleVersion,
      sourceUrl: a.step.sourceUrl, sourceQuote: a.step.sourceQuote, sourceLocator: a.step.sourceLocator }).returning();
    const first = await observeWarningBatch({ db: a.db, now, limit: 1 });
    expect(first).toMatchObject({ plans: 1, complete: false });
    const second = await observeWarningBatch({ db: a.db, now, limit: 1 });
    expect(second).toMatchObject({ plans: 1, complete: true });
    expect(second.cursor).not.toBe(first.cursor);
    const rows = await a.db.select().from(notificationWarningObservations);
    expect(new Set(rows.map(row => row.stepId))).toEqual(new Set([a.step.id, secondStep.id]));
  });
  it("commits at most 100 due Steps from a large Plan and resumes its suffix without repeating completed Steps", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await f.db.insert(steps).values(Array.from({ length: 104 }, () => ({ ...f.step, id: crypto.randomUUID() })));
    const first = await observeWarningBatch({ db: f.db, now, limit: 1 });
    expect(first).toMatchObject({ steps: 100, complete: false, cursor: null });
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(400);
    const second = await observeWarningBatch({ db: f.db, now, limit: 1, cursor: first.cursor });
    expect(second).toMatchObject({ steps: 5, complete: true });
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(420);
    expect(await observeWarningBatch({ db: f.db, now })).toMatchObject({ steps: 0, complete: true });
  });
  it("commits completed Step snapshots on interruption and resumes only unseen Steps on the next invocation", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await f.db.insert(steps).values(Array.from({ length: 19 }, () => ({ ...f.step, id: crypto.randomUUID() })));
    let checks = 0;
    const first = await observeWarningBatch({ db: f.db, now, continueScan: () => ++checks < 40 });
    expect(first.code).toBe("deferred");
    expect(first.steps).toBeGreaterThan(0); expect(first.steps).toBeLessThan(20);
    expect(first.cursor).toBeNull();
    const saved = await f.db.select().from(notificationWarningObservations);
    expect(saved).toHaveLength(first.steps * 4);
    const second = await observeWarningBatch({ db: f.db, now });
    expect(second).toMatchObject({ steps: 20 - first.steps, complete: true });
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(80);
  });
  it("uses UTC observation days independently of the database session time zone", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await f.db.execute(sql`set time zone 'America/Los_Angeles'`);
    try {
      const early = new Date("2026-11-26T01:00:00Z");
      await observeWarningBatch({ db: f.db, now: early });
      expect(await observeWarningBatch({ db: f.db, now: early })).toMatchObject({ plans: 0, changes: 0 });
    } finally { await f.db.execute(sql`set time zone 'UTC'`); }
  });
  it("treats a temporarily missing exact pin as four absent observations without phantom removal or recovery mail", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    const original = structuredClone(f.pack()); original.rules[0].status = "needs-re-check"; f.setPack(original);
    await observeWarningBatch({ db: f.db, now });
    f.setPack({ ...original, rules: [] });
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ changes: 0 });
    expect((await f.db.select().from(notificationWarningObservations)).every(row => !row.present)).toBe(true);
    f.setPack(original);
    expect(await observeWarningBatch({ db: f.db, now: day(2) })).toMatchObject({ changes: 0 });
    expect((await f.db.execute(sql`select id from search_changes`)).rows).toEqual([]);
  });
  it("rolls back partial observation progress when the cooperative budget expires", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    let calls = 0;
    expect(await observeWarningBatch({ db: f.db, now, continueScan: () => ++calls < 5 })).toMatchObject({ code: "deferred", plans: 0, cursor: null });
    expect(await f.db.select().from(notificationWarningObservations)).toEqual([]);
    expect(await observeWarningBatch({ db: f.db, now })).toMatchObject({ steps: 1, baselineSteps: 1 });
  });
  it("bounds candidate and Plan transaction waits before acquiring the capture barrier", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    const settings: { lock_timeout: string; statement_timeout: string }[] = [];
    const original = capture.captureBarrier;
    vi.spyOn(capture, "captureBarrier").mockImplementation(async tx => {
      const { rows } = await tx.execute<{ lock_timeout: string; statement_timeout: string }>(sql`
        select current_setting('lock_timeout') as lock_timeout,current_setting('statement_timeout') as statement_timeout`);
      settings.push(rows[0]);
      return original(tx);
    });
    await observeWarningBatch({ db: f.db, now });
    expect(settings.length).toBeGreaterThanOrEqual(2);
    expect(settings.every(row => row.lock_timeout === "2s" && row.statement_timeout === "5s")).toBe(true);
  });
  it("leaves no journal or partial snapshot when a journal write fails", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await observeWarningBatch({ db: f.db, now });
    const before = await f.db.select().from(notificationWarningObservations);
    const changed = structuredClone(f.pack()); changed.rules[0].status = "needs-re-check"; f.setPack(changed);
    await f.db.execute(sql`create function public.observer_test_fail() returns trigger language plpgsql as $$ begin raise exception 'observer_journal_failure'; end $$`);
    await f.db.execute(sql`create trigger observer_test_fail before insert on search_changes for each row execute function public.observer_test_fail()`);
    try {
      expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ failedPlans: 1, failedPlanIds: [f.plan.id], steps: 0 });
      expect(await f.db.select().from(notificationWarningObservations)).toEqual(before);
      expect((await f.db.execute(sql`select id from search_changes`)).rows).toEqual([]);
    } finally {
      await f.db.execute(sql`drop trigger observer_test_fail on search_changes`);
      await f.db.execute(sql`drop function public.observer_test_fail()`);
    }
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ changes: 1 });
  });
  it("silently advances inactive snapshots and does not manufacture removal/recovery changes", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    const changed = structuredClone(f.pack()); changed.rules[0].status = "needs-re-check"; f.setPack(changed);
    await observeWarningBatch({ db: f.db, now });
    await f.db.update(planStepOrigins).set({ earlierAt: now }).where(eq(planStepOrigins.stepId, f.step.id));
    changed.rules[0].status = "AI-drafted";
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ changes: 0, steps: 1 });
    await f.db.update(planStepOrigins).set({ earlierAt: null }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await observeWarningBatch({ db: f.db, now: day(2) })).toMatchObject({ changes: 0 });
    expect((await f.db.execute(sql`select id from search_changes`)).rows).toEqual([]);
  });
  it("keeps an origin's own property warning facts through A→B→A without a phantom removal", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const { observeWarningBatch } = await observer(); const f = await active();
    const pack = structuredClone(f.pack());
    pack.rules.push({ ...structuredClone(pack.rules[0]), version: 2, effectiveFrom: "2026-11-25", scope: { state: "MD" } });
    f.setPack(pack);
    const [other] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/observer-other-home",
      canonicalUrl: "https://example.com/observer-other-home", savedByUserId: f.people.buyer,
      addressLine: "2 Other St", city: "Rockville", state: "MD", zip: "20850" }).returning();
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(other), jurisdictionState: "MD", stateFips: "24",
      countyFips: "24031", countyName: "Montgomery", jurisdictionLookup: f.home.jurisdictionLookup }).where(eq(homes.id, other.id));
    const switchTo = async (homeId: string) => {
      const [plan] = await f.db.select().from(plans).where(eq(plans.id, f.plan.id));
      await f.db.update(plans).set({ facts: { ...plan.facts, intake: { ...readIntake(plan.facts), contextHomeId: homeId } } }).where(eq(plans.id, f.plan.id));
    };
    const planRow = async () => {
      const screen = await readPlanScreen(f.people.buyer, f.search.id);
      if (!screen.ok || screen.mode !== "stored") throw new Error("fixture screen");
      return [...screen.groups.open, ...screen.groups.earlier].find(row => row.id === f.step.id)!;
    };
    expect((await planRow()).source.warnings).not.toContain("Rule updated");
    await observeWarningBatch({ db: f.db, now });
    await switchTo(other.id);
    expect(await planRow()).toMatchObject({ readOnlyReason: "inactive_context" });
    expect((await planRow()).source.warnings).not.toContain("Rule updated");
    await observeWarningBatch({ db: f.db, now: day(1) });
    await switchTo(f.home.id);
    expect(await planRow()).toMatchObject({ readOnlyReason: null });
    expect(await observeWarningBatch({ db: f.db, now: day(2) })).toMatchObject({ changes: 0 });
    expect((await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, f.step.id)))
      .find(row => row.warningKind === "rule_updated")?.present).toBe(false);
    expect((await f.db.execute(sql`select kind,warning_kind from search_changes where step_id=${f.step.id} and kind in ('warning.added','warning.removed')`)).rows).toEqual([]);
  });
  it("does not observe deletion-fenced searches or alter Plan state, events or mail runtime", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    const before = await Promise.all([f.db.select().from(plans), f.db.select().from(steps), f.db.select().from(planEvents), f.db.select().from(notificationRuntime)]);
    await observeWarningBatch({ db: f.db, now });
    expect(await Promise.all([f.db.select().from(plans), f.db.select().from(steps), f.db.select().from(planEvents), f.db.select().from(notificationRuntime)])).toEqual(before);
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    const snapshot = await f.db.select().from(notificationWarningObservations);
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ plans: 0 });
    expect(await f.db.select().from(notificationWarningObservations)).toEqual(snapshot);
  });
  it.each(["needs-re-check", "retired", "updated"])("matches the actual Plan source warning for %s without changing screen/evidence", async mode => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const { observeWarningBatch } = await observer(); const f = await active();
    const changed = structuredClone(f.pack());
    if (mode === "updated") changed.rules.push({ ...changed.rules[0], version: 2, effectiveFrom: "2026-11-25" });
    else changed.rules[0].status = mode as "needs-re-check" | "retired";
    f.setPack(changed);
    const screen = await readPlanScreen(f.people.buyer, f.search.id);
    if (!screen.ok || screen.mode !== "stored") throw new Error("fixture screen");
    const row = Object.values(screen.groups).flat().find(row => "id" in row && row.id === f.step.id);
    expect(row).toBeDefined();
    const labels = { needs_recheck: "Needs re-check", rule_updated: "Rule updated", retired: "Retired rule", source_check_overdue: "Source check overdue" };
    await observeWarningBatch({ db: f.db, now });
    const observations = await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, f.step.id));
    for (const observation of observations) expect(observation.present).toBe(row!.source.warnings.includes(labels[observation.warningKind as keyof typeof labels]));
  });
  it("is disabled without a capture protocol, regardless of sending configuration", async () => {
    const { observeWarningBatch } = await observer(); const f = await active();
    await f.db.update(notificationRuntime).set({ captureProtocol: null }).where(eq(notificationRuntime.id, 1));
    expect(await observeWarningBatch({ db: f.db, now })).toMatchObject({ code: "disabled", plans: 0, complete: true });
    expect(await f.db.select().from(notificationWarningObservations)).toEqual([]);
  });
  it("matches Plan's real imported exact-pin calendar invalidation, including without current geography", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const { observeWarningBatch } = await observer(); const f = await active();
    const pack = structuredClone(f.pack()); pack.fixtureOnly = false;
    if (pack.rules[0].effect.kind !== "period") throw new Error("fixture period");
    pack.rules[0].effect = { ...pack.rules[0].effect, count: "business", calendarId: "observer.calendar", calendarVersion: 1 };
    pack.calendars = [{ calendarId: "observer.calendar", version: 1, weekendDays: [0, 6], holidays: [],
      coverageStart: "2025-01-01", coverageEnd: "2028-12-31", citations: pack.rules[0].citations }];
    vi.mocked(generationEvidence.load).mockRestore();
    const client = (f.db as unknown as { $client: PGlite }).$client;
    const apply = (value: typeof pack) => importStatePack(value, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: f.people.buyer, connect: async () => client });
    await apply(pack);
    await f.db.execute(sql`update rule_sources set next_due_at=${day(10).toISOString()}::timestamptz`);
    expect(await observeWarningBatch({ db: f.db, now })).toMatchObject({ changes: 0, baselineSteps: 1 });
    const next = structuredClone(pack); next.release = 2; next.rules = []; next.calendars[0].version = 2;
    next.calendars[0].holidays.push({ date: "2026-11-26", name: "Synthetic public calendar change" });
    await apply(next);
    expect(await observeWarningBatch({ db: f.db, now: day(1) })).toMatchObject({ changes: 1 });
    const screen = await readPlanScreen(f.people.buyer, f.search.id);
    if (!screen.ok || screen.mode !== "stored") throw new Error("fixture screen");
    const row = [...screen.groups.open, ...screen.groups.completed, ...screen.groups.earlier, ...screen.groups.afterClosing].find(row => row.id === f.step.id);
    expect(row!.source.warnings).toContain("Needs re-check");
    expect((await f.db.select().from(notificationWarningObservations)).find(row => row.warningKind === "needs_recheck")?.present).toBe(true);
    // The immutable pin still exists when current property geography disappears.
    await f.db.execute(sql`update homes set jurisdiction_lookup=null where id=${f.home.id}`);
    expect(await observeWarningBatch({ db: f.db, now: day(2) })).toMatchObject({ changes: 0 });
    expect((await f.db.select().from(notificationWarningObservations)).find(row => row.warningKind === "needs_recheck")?.present).toBe(true);
    await f.db.execute(sql`update rule_sources set next_due_at=${day(3).toISOString()}::timestamptz`);
    expect(await observeWarningBatch({ db: f.db, now: day(3) })).toMatchObject({ changes: 0 });
    expect(await observeWarningBatch({ db: f.db, now: day(4) })).toMatchObject({ changes: 1 });
    expect((await f.db.select().from(notificationWarningObservations)).find(row => row.warningKind === "source_check_overdue")?.present).toBe(true);
  });
});
