vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships, notificationDeliveries, notificationPreferences, notificationRuntime, user } from "../../lib/db/schema";
import * as access from "../../lib/notifications/digest-access";
import * as capture from "../../lib/notifications/capture-worker";
import { resetApp } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";

const firstDay = new Date("2026-11-26T12:00:00Z");
describe("docs/specs/notifications.md: RLT-56 Part 1 review scheduling", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(firstDay);
    await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_capture");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  async function fixture(count = 250) {
    const f = await datedReminderFixture(1);
    await f.db.delete(notificationPreferences);
    await f.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_capture", generation: 1,
      captureProtocol: 1, captureGeneration: 1, captureStartedAt: firstDay });
    const people = Array.from({ length: count }, (_, index) => ({ id: crypto.randomUUID(), email: `capture-review-${index}@example.invalid`, emailVerified: true, createdAt: firstDay, updatedAt: firstDay }));
    await f.db.insert(user).values(people);
    await f.db.insert(memberships).values(people.map(person => ({ searchId: f.searchId, userId: person.id, role: "family" })));
    await f.db.insert(notificationPreferences).values(people.map((person, index) => ({ id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`, searchId: f.searchId, userId: person.id })));
    return { ...f, people };
  }
  it("pages beyond 100 while budget remains without revisiting a preference in the same run", async () => {
    const f = await fixture();
    const real = access.reconcileDigestAccess; const visited: string[] = [];
    vi.spyOn(access, "reconcileDigestAccess").mockImplementation(async (...args) => { visited.push(args[0]!); return real(...args); });
    expect(await capture.runNotificationCapture({ elapsed: () => 0 })).toMatchObject({ code: "ok", access: 250 });
    expect(visited).toHaveLength(250); expect(new Set(visited).size).toBe(250);
    expect((await f.db.select().from(notificationPreferences)).every(row => row.digestAccessBaseline !== null)).toBe(true);
  });
  it("reaches all 250 preferences across three 100-row daily budgets, with null baselines first", async () => {
    const f = await fixture(); const real = access.reconcileDigestAccess;
    let spent = 0; let visited: string[] = [];
    vi.spyOn(access, "reconcileDigestAccess").mockImplementation(async (...args) => {
      const result = await real(...args); visited.push(args[0]!);
      if (visited.length === 100) spent = 25_000;
      return result;
    });
    for (let day = 0; day < 3; day++) {
      vi.setSystemTime(new Date(firstDay.getTime() + day * 86400_000)); spent = 0; visited = [];
      const unseen = (await f.db.select().from(notificationPreferences)).filter(row => !row.digestAccessBaseline).map(row => row.userId);
      expect((await capture.runNotificationCapture({ elapsed: () => spent })).code).toBe("deferred");
      expect(new Set(visited).size).toBe(visited.length);
      expect(visited.slice(0, Math.min(100, unseen.length)).every(id => unseen.includes(id))).toBe(true);
      const tracked = (await f.db.select().from(notificationPreferences)).filter(row => row.digestAccessBaseline !== null);
      expect(tracked).toHaveLength(Math.min(250, (day + 1) * 100));
    }
  });
  it("chooses the oldest tracked baseline before a lower-ID newer one", async () => {
    const f = await fixture(3);
    for (const [index, days] of [1, 6, 2].entries()) {
      await f.db.update(notificationPreferences).set({ digestAccessBaseline: { version: 1, captureGeneration: 1,
        observedAt: new Date(firstDay.getTime() - days * 86400_000).toISOString(), membership: null, participants: [], assignments: [] } })
        .where(eq(notificationPreferences.userId, f.people[index].id));
    }
    const real = access.reconcileDigestAccess; const visited: string[] = []; let spent = 0;
    vi.spyOn(access, "reconcileDigestAccess").mockImplementation(async (...args) => {
      const value = await real(...args); visited.push(args[0]!); spent = 10_000; return value;
    });
    expect((await capture.runNotificationCapture({ elapsed: () => spent })).code).toBe("deferred");
    expect(visited).toEqual([f.people[1].id]);
  });
  it("sends that day's reminders before a capture-only lease release failure", async () => {
    const f = await datedReminderFixture(1);
    await f.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_capture", generation: 1,
      captureProtocol: 1, captureGeneration: 1, captureStartedAt: firstDay });
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("CRON_SECRET", "synthetic-capture-review-cron");
    vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-capture-review-webhook");
    const real = capture.runNotificationCapture;
    vi.spyOn(capture, "runNotificationCapture").mockImplementation(async () => {
      await f.db.execute(sql`create function pg_temp.refuse_capture_release() returns trigger language plpgsql as $$ begin
        if old.lease_token is not null and new.lease_token is null then raise exception 'PRIVATE-RELEASE-FAILURE'; end if; return new; end $$`);
      await f.db.execute(sql`create trigger rlt56_release_failure before update on notification_runtime for each row execute function pg_temp.refuse_capture_release()`);
      return real();
    });
    try {
      const { GET } = await import("../../app/api/cron/notifications/route");
      const response = await GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-capture-review-cron" } }));
      expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ accepted: 1 });
      expect(await getDb().select().from(notificationDeliveries)).toMatchObject([{ state: "accepted" }]);
      expect((await f.db.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1)))[0].leaseToken).not.toBeNull();
    } finally {
      await f.db.execute(sql`drop trigger if exists rlt56_release_failure on notification_runtime`);
      await f.db.execute(sql`drop function if exists pg_temp.refuse_capture_release()`);
    }
  });
});
