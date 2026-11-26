vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import type { Mailer } from "../../lib/email/mailer";
import * as reminderPolicy from "../../lib/notifications/reminders";
import { runNotificationWorker } from "../../lib/notifications/worker";
import { datedReminderFixture } from "../notifications/reminder-fixtures";
import { createHardeningPool, hardeningDatabaseUrl } from "./postgres";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(yes => { resolve = yes; });
  return { promise, resolve };
}
function gatedTransport(memory: MemoryMailer) {
  const entered = deferred(); const release = deferred();
  const transport: Mailer = { async send(mail) { entered.resolve(); await release.promise; return memory.send(mail); } };
  return { entered, release, transport };
}

describe("docs/specs/notifications.md · real PG17 worker lease and duplicate group races", () => {
  let pool: Pool;
  let memory: MemoryMailer;
  const clock = new Date(); clock.setUTCHours(12, 0, 0, 0);
  beforeAll(async () => {
    const target = new URL(hardeningDatabaseUrl());
    // This helper owns only the lead-allocated lane, never another fixture.
    if (target.port !== "55036" || target.username !== "realti_test") throw new Error("worker race requires allocated PG17 lane 55036 / realti_test");
    pool = createHardeningPool();
    const { rows } = await pool.query("select current_database() as db, current_user as role, current_setting('server_version_num')::int as version");
    expect(rows[0]).toMatchObject({ db: "realti_ci_hardening", role: "realti_test" });
    expect(rows[0].version).toBeGreaterThanOrEqual(170000); expect(rows[0].version).toBeLessThan(180000);
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  });
  beforeEach(async () => {
    await pool.query('truncate table mail_attempts, mail_suppressions, mail_webhook_receipts, notification_runtime, steps, participants, deals, plans, invitations, memberships, searches cascade');
    await pool.query('delete from "user"');
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(clock);
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "worker1", keys: { worker1: "synthetic-worker-race-hash-key-1234567" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "worker1", keys: { worker1: "synthetic-worker-race-unsubscribe-key-1234567" } }));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    await getDb().insert(schema.notificationRuntime).values({ id: 1, generation: 1, senderOrigin: "https://realti.example", projectId: "prj_test" });
    memory = new MemoryMailer();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  afterAll(async () => { setTestDb(null); await pool?.end(); });
  async function holdRuntime() {
    const client = await pool.connect();
    await client.query("begin"); await client.query("select id from notification_runtime where id=1 for update");
    return client;
  }
  async function release(client: PoolClient) { try { await client.query("rollback"); } finally { client.release(); } }

  it("two workers blocked on separate backends create and hand off exactly one daily envelope", async () => {
    await datedReminderFixture();
    const gate = gatedTransport(memory); const holder = await holdRuntime();
    const opts = { transport: gate.transport, now: () => clock };
    const a = runNotificationWorker(opts); const b = runNotificationWorker(opts);
    let unlocked = false;
    try {
      await vi.waitFor(async () => {
        const { rows } = await pool.query("select count(distinct pid)::int as n from pg_stat_activity where datname=current_database() and cardinality(pg_blocking_pids(pid))>0");
        expect(rows[0].n).toBeGreaterThanOrEqual(2);
      }, { timeout: 5000, interval: 10 });
      await release(holder); unlocked = true;
      await gate.entered.promise;
      expect((await Promise.race([a, b])).code).toBe("busy");
      expect((await pool.query("select count(*)::int as n from mail_attempts")).rows[0].n).toBe(1);
      expect((await pool.query("select count(*)::int as n from notification_deliveries")).rows[0].n).toBe(1);
      gate.release.resolve();
      expect((await Promise.all([a, b])).map(r => r.code).sort()).toEqual(["busy", "ok"]);
      expect(memory.sent).toHaveLength(1);
      expect((await pool.query("select lease_token,last_success_at from notification_runtime")).rows[0]).toMatchObject({ lease_token: null, last_success_at: clock });
    } finally { gate.release.resolve(); if (!unlocked) await release(holder); await Promise.allSettled([a, b]); }
  });

  it("330-second reclaim prevents an old worker from checkpointing or clearing its successor", async () => {
    await datedReminderFixture();
    const oldGate = gatedTransport(memory); const nextGate = gatedTransport(memory);
    const old = runNotificationWorker({ transport: oldGate.transport, now: () => clock });
    let next: ReturnType<typeof runNotificationWorker> | undefined;
    try {
      await oldGate.entered.promise;
      const [oldRuntime] = await getDb().select().from(schema.notificationRuntime);
      expect(oldRuntime.leaseExpiresAt?.getTime()).toBe(clock.getTime() + 330_000);
      expect((await runNotificationWorker({ transport: memory, now: () => new Date(clock.getTime() + 329_999) })).code).toBe("busy");
      const later = new Date(clock.getTime() + 330_001);
      next = runNotificationWorker({ transport: nextGate.transport, now: () => later });
      await nextGate.entered.promise;
      const [successor] = await getDb().select().from(schema.notificationRuntime);
      expect(successor.leaseToken).not.toBe(oldRuntime.leaseToken);
      oldGate.release.resolve();
      expect((await old).code).toBe("stale");
      expect((await getDb().select().from(schema.notificationRuntime))[0]).toMatchObject({ leaseToken: successor.leaseToken, lastSuccessAt: null });
      nextGate.release.resolve();
      expect((await next).code).toBe("ok");
      expect(memory.sent).toHaveLength(1);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(2);
      expect((await getDb().select().from(schema.notificationDeliveries))[0]).toMatchObject({ state: "accepted", attemptCount: 2 });
    } finally { oldGate.release.resolve(); nextGate.release.resolve(); await Promise.allSettled([old, ...(next ? [next] : [])]); }
  });

  it("a cursor resume racing a stale worker never rediscovers completed preferences or double-sends", async () => {
    const fs = [await datedReminderFixture(1, "resume-a@example.com"), await datedReminderFixture(1, "resume-b@example.com"), await datedReminderFixture(1, "resume-c@example.com")];
    const prefs = await getDb().select().from(schema.notificationPreferences).orderBy(schema.notificationPreferences.id);
    expect(fs).toHaveLength(3);
    let used = 0;
    const read = reminderPolicy.readReminderGroup;
    const scanning = vi.spyOn(reminderPolicy, "readReminderGroup").mockImplementation(async (...args) => { const result = await read(...args); used += 90_000; return result; });
    const partial = await runNotificationWorker({ transport: memory, now: () => clock, elapsed: () => used });
    expect(partial).toMatchObject({ code: "deferred", groups: 1, accepted: 1 });
    expect((await getDb().select().from(schema.notificationRuntime))[0].cursor).toBe(prefs[0].id);
    scanning.mockClear().mockImplementation(read); used = 0;
    const oldGate = gatedTransport(memory); const nextGate = gatedTransport(memory);
    // The prior run persisted the shared one-second send pacing boundary.
    const oldAt = new Date(clock.getTime() + 1000);
    const old = runNotificationWorker({ transport: oldGate.transport, now: () => oldAt });
    let next: ReturnType<typeof runNotificationWorker> | undefined;
    try {
      await oldGate.entered.promise;
      expect(scanning.mock.calls.map(call => call[1])).toEqual(prefs.slice(1).map(pref => pref.id));
      let later = new Date(oldAt.getTime() + 330_001);
      next = runNotificationWorker({ transport: nextGate.transport, now: () => later, wait: async ms => { later = new Date(later.getTime() + ms); } });
      await nextGate.entered.promise;
      const [successor] = await getDb().select().from(schema.notificationRuntime);
      expect(successor.cursor).toBe("ffffffff-ffff-ffff-ffff-ffffffffffff");
      expect(scanning.mock.calls.map(call => call[1])).toEqual(prefs.slice(1).map(pref => pref.id));
      oldGate.release.resolve(); expect((await old).code).toBe("stale");
      expect((await getDb().select().from(schema.notificationRuntime))[0]).toMatchObject({ cursor: successor.cursor, leaseToken: successor.leaseToken, lastSuccessAt: null });
      nextGate.release.resolve(); expect((await next).code).toBe("ok");
      expect(memory.sent).toHaveLength(3);
      expect(await getDb().select().from(schema.notificationDeliveries)).toHaveLength(3);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(4);
    } finally { oldGate.release.resolve(); nextGate.release.resolve(); await Promise.allSettled([old, ...(next ? [next] : [])]); }
  });

  it("production run state uses database time rather than a skewed process Date", async () => {
    vi.setSystemTime(new Date("2040-01-01T12:00:00Z"));
    const before = (await pool.query("select clock_timestamp() as now")).rows[0].now as Date;
    const result = await runNotificationWorker({ transport: memory });
    const after = (await pool.query("select clock_timestamp() as now")).rows[0].now as Date;
    const [runtime] = await getDb().select().from(schema.notificationRuntime).where(eq(schema.notificationRuntime.id, 1));
    if (before.getUTCHours() < 10) {
      expect(result.code).toBe("too_early");
      expect(runtime).toMatchObject({ runStartedAt: null, lastSuccessAt: null, batchOn: null, cursor: null });
    } else {
      expect(result.code).toBe("ok");
      expect(runtime.runStartedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(runtime.lastSuccessAt!.getTime()).toBeLessThanOrEqual(after.getTime());
      expect(runtime.batchOn).toBe(before.toISOString().slice(0, 10));
    }
    expect(memory.sent).toHaveLength(0);
  });
});
