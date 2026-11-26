vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { resetApp } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";
import { notificationPreferences, notificationRuntime, notificationWarningObservations, steps, user } from "../../lib/db/schema";

describe("docs/specs/notifications.md: capture without digest delivery", () => {
  beforeEach(async () => {
    await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_capture");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
    vi.stubEnv("MAIL_HASH_KEY", undefined); vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", undefined);
    vi.stubEnv("AUTH_RESEND_KEY", undefined); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", undefined);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  async function fixture() {
    // This fixture opts into reminders before mail keys are intentionally absent.
    const f = await datedReminderFixture(1);
    await f.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_capture",
      captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date(), generation: 1 });
    return f;
  }
  it("observes and reconciles with sending off and no postal address or mail keys, without claiming mail success", async () => {
    const f = await fixture();
    const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
    expect(await runNotificationCapture()).toMatchObject({ code: "ok", access: 1 });
    const [runtime] = await f.db.select().from(notificationRuntime);
    expect(runtime).toMatchObject({ runStartedAt: null, lastSuccessAt: null, batchOn: null, cursor: null, leaseToken: null });
    for (const table of ["notification_deliveries", "notification_opportunities", "mail_attempts"])
      expect((await f.db.execute(sql.raw(`select count(*)::int as n from ${table}`))).rows).toEqual([{ n: 0 }]);
  });
  it("refuses Preview and the wrong selected production project without changing shared runtime", async () => {
    const f = await fixture(); const before = await f.db.select().from(notificationRuntime);
    const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
    vi.stubEnv("VERCEL_ENV", "preview"); expect((await runNotificationCapture()).code).toBe("disabled");
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_wrong");
    expect((await runNotificationCapture()).code).toBe("disabled");
    expect(await f.db.select().from(notificationRuntime)).toEqual(before);
  });
  it("keeps an active mail lease untouched and stops after capture is disabled", async () => {
    const f = await fixture(); const token = crypto.randomUUID();
    await f.db.update(notificationRuntime).set({ leaseToken: token, leaseExpiresAt: new Date(Date.now() + 330_000) }).where(eq(notificationRuntime.id, 1));
    const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
    expect((await runNotificationCapture()).code).toBe("busy");
    expect((await f.db.select().from(notificationRuntime))[0].leaseToken).toBe(token);
    await f.db.update(notificationRuntime).set({ captureProtocol: null }).where(eq(notificationRuntime.id, 1));
    expect((await runNotificationCapture()).code).toBe("disabled");
  });
  it("uses the existing authenticated Cron for capture even when delivery is disabled", async () => {
    const f = await fixture(); vi.stubEnv("CRON_SECRET", "synthetic-capture-cron");
    const { GET, HEAD } = await import("../../app/api/cron/notifications/route");
    const denied = await GET(new Request("https://realti.example/api/cron/notifications"));
    expect(denied.status).toBe(401); expect(HEAD().status).toBe(405);
    const response = await GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-capture-cron" } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ code: "capture_only", capture: { access: 1 } });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await f.db.select().from(notificationRuntime))[0]).toMatchObject({ runStartedAt: null, lastSuccessAt: null });
  });
  it("advances past unavailable preference scopes rather than starving a later authorized subscription", async () => {
    const f = await fixture();
    const later = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await f.db.update(notificationPreferences).set({ id: later });
    const people = Array.from({ length: 100 }, (_, index) => ({ id: crypto.randomUUID(), name: "", email: `former-${index}@example.invalid`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() }));
    await f.db.insert(user).values(people);
    await f.db.insert(notificationPreferences).values(people.map((person, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, searchId: f.searchId, userId: person.id })));
    const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
    expect(await runNotificationCapture()).toMatchObject({ code: "ok", access: 1 });
    expect(await runNotificationCapture()).toMatchObject({ code: "ok", access: 0 });
    expect((await f.db.select().from(notificationPreferences).where(eq(notificationPreferences.id, later)))[0].digestAccessBaseline).not.toBeNull();
  });
  it("continues a committed observer chunk while budget remains instead of starving the same large Plan each day", async () => {
    const f = await fixture();
    await f.db.update(steps).set({ sourceKind: "state_rule", sourceRuleKey: "PA.missing.pin", sourceRuleVersion: "1", sourceUrl: "https://public.example.invalid/rule", sourceQuote: "Public fixture evidence" }).where(eq(steps.planId, f.plan.id));
    const [step] = await f.db.select().from(steps).where(eq(steps.planId, f.plan.id));
    await f.db.insert(steps).values(Array.from({ length: 104 }, () => ({ ...step, id: crypto.randomUUID() })));
    const { runNotificationCapture } = await import("../../lib/notifications/capture-worker");
    expect((await runNotificationCapture()).code).toBe("ok");
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(420);
  });
  it("does not let a capture-only failure suppress existing reminder delivery", async () => {
    const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(noon);
    const f = await fixture();
    vi.stubEnv("CRON_SECRET", "synthetic-capture-cron"); vi.stubEnv("NOTIFY_SEND_ENABLED", "true");
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "capture1", keys: { capture1: "synthetic-capture-hash-key-test-only-123" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "capture1", keys: { capture1: "synthetic-capture-unsubscribe-key-test-only-123" } }));
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid");
    const worker = await import("../../lib/notifications/worker");
    const realWorker = worker.runNotificationWorker;
    const spy = vi.spyOn(worker, "runNotificationWorker").mockImplementation(() => realWorker({ now: () => noon }));
    await f.db.execute(sql`create function pg_temp.refuse_digest_capture() returns trigger language plpgsql as $$ begin
      if new.digest_access_baseline is not null then raise exception 'PRIVATE-CAPTURE-ERROR-CANARY'; end if; return new; end $$`);
    await f.db.execute(sql`create trigger rlt56_capture_failure before update on notification_preferences for each row execute function pg_temp.refuse_digest_capture()`);
    try {
      const { GET } = await import("../../app/api/cron/notifications/route");
      const response = await GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-capture-cron" } }));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ accepted: 1 });
    } finally {
      spy.mockRestore();
      await f.db.execute(sql`drop trigger rlt56_capture_failure on notification_preferences`);
      await f.db.execute(sql`drop function pg_temp.refuse_digest_capture()`);
    }
  });
});
