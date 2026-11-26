vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { memberships, notificationPreferences, notificationRuntime, notificationWarningObservations, plans, searches, steps } from "../../lib/db/schema";
import { observeWarningBatch } from "../../lib/notifications/warning-observer";
import { generationEvidence } from "../../lib/plans/evidence";
import { reviewPack } from "../plans/changes-fixtures";
import { insertUser, resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";

const now = new Date("2026-11-26T12:00:00Z");
const day = (n: number) => new Date(now.getTime() + n * 86400000);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function fixture() {
  const { db } = await resetApp();
  const owner = await insertUser("warning-review-private@example.com");
  const pack = reviewPack();
  vi.spyOn(generationEvidence, "load").mockResolvedValue({ packs: [pack], checks: [] });
  await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: now });
  const addPlan = async (n: number, count = 1, id = uuid(n)) => {
    const [search] = await db.insert(searches).values({ ownerUserId: owner.id, name: "PRIVATE-SEARCH-CANARY" }).returning();
    await db.insert(memberships).values({ searchId: search.id, userId: owner.id, role: "buyer" });
    const [plan] = await db.insert(plans).values({ id, searchId: search.id }).returning();
    const rows = await db.insert(steps).values(Array.from({ length: count }, (_, i) => ({ id: uuid(n * 1000 + i + 1), planId: plan.id,
      title: "PRIVATE-STEP-CANARY", reason: "PRIVATE-REASON-CANARY", domain: "general", ownerRole: "buyer", sourceKind: "state_rule",
      sourceUrl: pack.sources[0].url, sourceQuote: pack.rules[0].citations[0].quote,
      sourceRuleKey: pack.rules[0].ruleId, sourceRuleVersion: "1" }))).returning();
    return { plan, steps: rows };
  };
  return { db, owner, addPlan };
}

describe("docs/specs/notifications.md — isolated and fair warning observation", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("isolates a poison Plan, leaves it due for retry, and reports its identity only to the internal caller", async () => {
    const f = await fixture(); const bad = await f.addPlan(1); const good = await f.addPlan(2);
    await f.db.execute(sql`create function public.warning_review_poison() returns trigger language plpgsql as $$ begin
      if new.step_id='00000000-0000-4000-8000-000000001001'::uuid then raise exception 'PRIVATE-ERROR-CANARY'; end if;
      return new; end $$`);
    await f.db.execute(sql`create trigger warning_review_poison before insert on notification_warning_observations for each row execute function public.warning_review_poison()`);
    const output = captureLogStreams();
    try {
      const first = await observeWarningBatch({ db: f.db, now });
      expect(first).toMatchObject({ failedPlans: 1, failedPlanIds: [bad.plan.id], steps: 1 });
      expect(await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, bad.steps[0].id))).toEqual([]);
      expect(await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, good.steps[0].id))).toHaveLength(4);
      expect(await observeWarningBatch({ db: f.db, now, excludePlanIds: first.failedPlanIds })).toMatchObject({ failedPlans: 0, steps: 0, complete: true });
      expect(await observeWarningBatch({ db: f.db, now })).toMatchObject({ failedPlans: 1, failedPlanIds: [bad.plan.id], steps: 0 });
      const logs = output.lines().join("\n");
      expect(logs).toContain('"code":"unknown"');
      for (const secret of [f.owner.id, f.owner.email, bad.plan.id, "PRIVATE-ERROR-CANARY", "PRIVATE-SEARCH-CANARY", "PRIVATE-STEP-CANARY"])
        expect(logs).not.toContain(secret);
    } finally {
      output.restore();
      await f.db.execute(sql`drop trigger warning_review_poison on notification_warning_observations`);
      await f.db.execute(sql`drop function public.warning_review_poison()`);
    }
  });
  it("uses durable Plan staleness to reach later Plans across daily budgets", async () => {
    const f = await fixture(); const first = await f.addPlan(1); const second = await f.addPlan(2); const third = await f.addPlan(3);
    for (let n = 0; n < 3; n++) expect(await observeWarningBatch({ db: f.db, now: day(n), limit: 1 })).toMatchObject({ steps: 1 });
    const rows = await f.db.select().from(notificationWarningObservations);
    expect(new Set(rows.map(row => row.stepId))).toEqual(new Set([first.steps[0].id, second.steps[0].id, third.steps[0].id]));
  });
  it("keeps actual capture-job access reconciliation and healthy observations working beside a poison Plan", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const f = await fixture(); const bad = await f.addPlan(1); const good = await f.addPlan(2);
    await f.db.insert(notificationPreferences).values({ searchId: good.plan.searchId, userId: f.owner.id });
    await f.db.update(notificationRuntime).set({ senderOrigin: "https://realti.example", projectId: "prj_review", generation: 1 }).where(eq(notificationRuntime.id, 1));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_review");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
    await f.db.execute(sql`create function public.warning_review_job_poison() returns trigger language plpgsql as $$ begin
      if new.step_id='00000000-0000-4000-8000-000000001001'::uuid then raise exception 'PRIVATE-ERROR-CANARY'; end if;
      return new; end $$`);
    await f.db.execute(sql`create trigger warning_review_job_poison before insert on notification_warning_observations for each row execute function public.warning_review_job_poison()`);
    try {
      const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
      const result = await runNotificationCapture();
      expect(result).toMatchObject({ code: "deferred", plans: 1, access: 1 });
      expect(await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, good.steps[0].id))).toHaveLength(4);
      expect(await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, bad.steps[0].id))).toEqual([]);
      const [pref] = await f.db.select().from(notificationPreferences);
      expect(pref.digestAccessBaseline).not.toBeNull();
      expect(pref).toMatchObject({ reminders: false, digest: false, copies: false, revision: 0 });
      for (const privateId of [bad.plan.id, good.plan.id, f.owner.id]) expect(JSON.stringify(result)).not.toContain(privateId);
    } finally {
      await f.db.execute(sql`drop trigger warning_review_job_poison on notification_warning_observations`);
      await f.db.execute(sql`drop function public.warning_review_job_poison()`);
    }
  });
  it("puts a partially observed Plan behind an unseen Plan rather than monopolizing the next date", async () => {
    const f = await fixture(); const large = await f.addPlan(1, 105); const unseen = await f.addPlan(2);
    expect(await observeWarningBatch({ db: f.db, now, limit: 1 })).toMatchObject({ steps: 100, complete: false });
    expect(await observeWarningBatch({ db: f.db, now: day(1), limit: 1 })).toMatchObject({ steps: 1 });
    expect(await f.db.select().from(notificationWarningObservations).where(eq(notificationWarningObservations.stepId, unseen.steps[0].id))).toHaveLength(4);
    expect((await f.db.select().from(notificationWarningObservations)).filter(row => large.steps.some(step => step.id === row.stepId))).toHaveLength(400);
  });
  it("reaches a huge Plan's unseen Step suffix across dates instead of restarting its UUID prefix", async () => {
    const f = await fixture(); const large = await f.addPlan(1, 205);
    for (let n = 0; n < 3; n++) expect(await observeWarningBatch({ db: f.db, now: day(n), limit: 1 })).toMatchObject({ steps: 100 });
    const rows = await f.db.select().from(notificationWarningObservations);
    expect(rows).toHaveLength(large.steps.length * 4);
    expect(new Set(rows.map(row => row.stepId)).size).toBe(205);
  });
  it("rotates equally unseen poison Plans across UTC dates even when each daily budget fits only one", async () => {
    const f = await fixture();
    const ids = ["10000000-0000-4000-8000-000000000001", "50000000-0000-4000-8000-000000000002",
      "90000000-0000-4000-8000-000000000003", "d0000000-0000-4000-8000-000000000004"];
    for (let i = 0; i < ids.length; i++) await f.addPlan(i + 1, 1, ids[i]);
    await f.db.execute(sql`create function public.warning_review_all_poison() returns trigger language plpgsql as $$ begin raise exception 'PRIVATE-POISON-CANARY'; end $$`);
    await f.db.execute(sql`create trigger warning_review_all_poison before insert on notification_warning_observations for each row execute function public.warning_review_all_poison()`);
    const attempted = new Set<string>();
    try {
      for (let n = 0; n < 12; n++) {
        const result = await observeWarningBatch({ db: f.db, now: day(n), limit: 1 });
        expect(result.failedPlans).toBe(1); attempted.add(result.failedPlanIds[0]);
      }
      expect(attempted).toEqual(new Set(ids));
    } finally {
      await f.db.execute(sql`drop trigger warning_review_all_poison on notification_warning_observations`);
      await f.db.execute(sql`drop function public.warning_review_all_poison()`);
    }
  });
});
