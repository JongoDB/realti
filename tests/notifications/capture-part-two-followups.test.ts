vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships, notificationPreferences, notificationRuntime } from "../../lib/db/schema";
import { resetApp, insertUser } from "../helpers/db";
import { createSearch } from "../../lib/searches/create-search";
import * as worker from "../../lib/notifications/worker";
import { runNotificationCapture } from "../../lib/notifications/capture-worker";

describe("docs/specs/notifications.md: Part 2 capture continuity follow-ups", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
    await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_capture_followups");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("isolates a failed preference, baselines later rows, and retries the failed row next invocation", async () => {
    const db = getDb(); const owner = await insertUser("owner-followups@example.invalid");
    const search = await createSearch(owner.id, "PRIVATE-WORKSPACE");
    if (!search.ok) throw new Error("fixture");
    const people = await Promise.all([insertUser("poison-followups@example.invalid"), insertUser("healthy-followups@example.invalid")]);
    await db.insert(memberships).values(people.map(p => ({ searchId: search.searchId, userId: p.id, role: "family" })));
    await db.insert(notificationPreferences).values(people.map((p, index) => ({ id: `10000000-0000-4000-8000-00000000000${index}`, searchId: search.searchId, userId: p.id })));
    await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_capture_followups", captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date(Date.now() - 60_000) });
    await db.execute(sql`create function pg_temp.refuse_one_baseline() returns trigger language plpgsql as $$ begin
      if new.id='10000000-0000-4000-8000-000000000000' then raise exception 'PRIVATE-ACCESS-FAILURE'; end if; return new; end $$`);
    await db.execute(sql`create trigger refuse_one_baseline before update on notification_preferences for each row execute function pg_temp.refuse_one_baseline()`);
    try {
      const result = await runNotificationCapture({ elapsed: () => 0 });
      expect(result).toMatchObject({ code: "deferred", access: 1 });
      const rows = await db.select().from(notificationPreferences).orderBy(notificationPreferences.id);
      expect(rows[0].digestAccessBaseline).toBeNull(); expect(rows[1].digestAccessBaseline).not.toBeNull();
      expect(JSON.stringify(result)).not.toContain(people[0].id);
    } finally {
      await db.execute(sql`drop trigger refuse_one_baseline on notification_preferences`);
      await db.execute(sql`drop function pg_temp.refuse_one_baseline()`);
    }
    expect(await runNotificationCapture({ elapsed: () => 0 })).toMatchObject({ code: "ok", access: 1 });
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, people[0].id)))[0].digestAccessBaseline).not.toBeNull();
  });
  it("still captures changes after the mail worker throws, without exposing the failure", async () => {
    const db = getDb(); const owner = await insertUser("mail-throw-followups@example.invalid");
    const search = await createSearch(owner.id, "PRIVATE-CAPTURE-AFTER-MAIL");
    if (!search.ok) throw new Error("fixture");
    await db.insert(notificationPreferences).values({ searchId: search.searchId, userId: owner.id });
    await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_capture_followups", captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date(Date.now() - 60_000) });
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("CRON_SECRET", "synthetic-part-two-secret");
    vi.spyOn(worker, "runNotificationWorker").mockRejectedValue(new Error("PRIVATE-MAIL-WORKER-ERROR"));
    const { GET } = await import("../../app/api/cron/notifications/route");
    const response = await GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-part-two-secret" } }));
    expect(response.status).toBe(500); expect(await response.text()).toBe('{"code":"retry"}');
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, owner.id)))[0].digestAccessBaseline).not.toBeNull();
    expect((await db.select().from(notificationRuntime))[0].leaseToken).toBeNull();
  });

});
