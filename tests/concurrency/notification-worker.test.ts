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
import { claimNotificationRun, dispatchEnvelope, queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { notificationScanStart, SCAN_COMPLETE, SCAN_WRAP } from "../../lib/notifications/scan-order";
import { renderEnvelope } from "../../lib/notifications/template";
import { MailFailure } from "../../lib/email/failure";
import { generationEvidence } from "../../lib/plans/evidence";
import { emptyIntake } from "../../lib/plans/model";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { reviewPack } from "../plans/changes-fixtures";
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
  let clock: Date;
  beforeAll(async () => {
    // The shared guard validates the explicitly supplied disposable target.
    hardeningDatabaseUrl();
    pool = createHardeningPool();
    const { rows } = await pool.query("select current_database() as db, current_setting('server_version_num')::int as version, clock_timestamp() as now");
    expect(rows[0]).toMatchObject({ db: "realti_ci_hardening" });
    expect(rows[0].version).toBeGreaterThanOrEqual(170000); expect(rows[0].version).toBeLessThan(180000);
    // Real PostgreSQL consent timestamps ignore the process fake Date. Keep
    // the injected race clock after them at every real UTC hour.
    clock = new Date(rows[0].now); clock.setUTCDate(clock.getUTCDate() + 1); clock.setUTCHours(12, 0, 0, 0);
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

  it("a stale worker cannot overwrite a successor after a checkpointed suffix-to-prefix wrap", async () => {
    await datedReminderFixture(1, "wrap-a@example.com"); await datedReminderFixture(1, "wrap-b@example.com"); await datedReminderFixture(1, "wrap-c@example.com");
    const prefs = await getDb().select().from(schema.notificationPreferences).orderBy(schema.notificationPreferences.id);
    const boundary = notificationScanStart(clock.toISOString().slice(0, 10));
    const number = BigInt(`0x${boundary.replaceAll("-", "")}`);
    const uuid = (value: bigint) => { const hex = value.toString(16).padStart(32, "0"); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`; };
    const ids = [uuid(number - 1n), boundary, uuid(number + 1n)];
    for (let n = 0; n < prefs.length; n++) await getDb().update(schema.notificationPreferences).set({ id: ids[n] }).where(eq(schema.notificationPreferences.id, prefs[n].id));
    let used = 0; let at = new Date(clock);
    const read = reminderPolicy.readReminderGroup;
    const scanning = vi.spyOn(reminderPolicy, "readReminderGroup").mockImplementation(async (...args) => { const result = await read(...args); used += 60_000; return result; });
    const partial = await runNotificationWorker({ transport: memory, now: () => at, elapsed: () => used, wait: async ms => { at = new Date(at.getTime() + ms); used += ms; } });
    expect(partial).toMatchObject({ code: "deferred", groups: 2, accepted: 2 });
    expect(scanning.mock.calls.map(call => call[1])).toEqual([ids[1], ids[2], ids[0]]);
    expect((await getDb().select().from(schema.notificationRuntime))[0].cursor).toBe(SCAN_WRAP);
    scanning.mockClear().mockImplementation(read);
    const oldGate = gatedTransport(memory); const nextGate = gatedTransport(memory);
    const oldAt = new Date(at.getTime() + 1000);
    const old = runNotificationWorker({ transport: oldGate.transport, now: () => oldAt });
    let next: ReturnType<typeof runNotificationWorker> | undefined;
    try {
      await oldGate.entered.promise;
      expect(scanning.mock.calls.map(call => call[1])).toEqual([ids[0]]);
      let later = new Date(oldAt.getTime() + 330_001);
      next = runNotificationWorker({ transport: nextGate.transport, now: () => later, wait: async ms => { later = new Date(later.getTime() + ms); } });
      await nextGate.entered.promise;
      const [successor] = await getDb().select().from(schema.notificationRuntime);
      expect(successor.cursor).toBe(SCAN_COMPLETE);
      expect(scanning.mock.calls.map(call => call[1])).toEqual([ids[0]]);
      oldGate.release.resolve(); expect((await old).code).toBe("stale");
      expect((await getDb().select().from(schema.notificationRuntime))[0]).toMatchObject({ cursor: successor.cursor, leaseToken: successor.leaseToken, lastSuccessAt: null });
      nextGate.release.resolve(); expect((await next).code).toBe("ok");
      expect(memory.sent).toHaveLength(3);
      expect(await getDb().select().from(schema.notificationDeliveries)).toHaveLength(3);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(4);
    } finally { oldGate.release.resolve(); nextGate.release.resolve(); await Promise.allSettled([old, ...(next ? [next] : [])]); }
  });

  it("racing new-day workers reset yesterday's partial cursor and scan the entire new daily rotation once", async () => {
    await datedReminderFixture(1, "newday-a@example.com"); await datedReminderFixture(1, "newday-b@example.com"); await datedReminderFixture(1, "newday-c@example.com");
    const prefs = await getDb().select().from(schema.notificationPreferences).orderBy(schema.notificationPreferences.id);
    await getDb().update(schema.notificationRuntime).set({ batchOn: new Date(clock.getTime() - 86400000).toISOString().slice(0, 10), cursor: prefs[1].id });
    const boundary = notificationScanStart(clock.toISOString().slice(0, 10));
    const ordered = [...prefs.filter(pref => pref.id >= boundary), ...prefs.filter(pref => pref.id < boundary)].map(pref => pref.id);
    const scanning = vi.spyOn(reminderPolicy, "readReminderGroup");
    const gate = gatedTransport(memory); const holder = await holdRuntime(); let unlocked = false;
    let at = new Date(clock);
    const deps = { transport: gate.transport, now: () => at, wait: async (ms: number) => { at = new Date(at.getTime() + ms); } };
    const a = runNotificationWorker(deps), b = runNotificationWorker(deps);
    try {
      await vi.waitFor(async () => {
        const { rows } = await pool.query("select count(distinct pid)::int as n from pg_stat_activity where datname=current_database() and cardinality(pg_blocking_pids(pid))>0");
        expect(rows[0].n).toBeGreaterThanOrEqual(2);
      }, { timeout: 5000, interval: 10 });
      await release(holder); unlocked = true; await gate.entered.promise;
      expect((await Promise.race([a, b])).code).toBe("busy");
      expect(scanning.mock.calls.map(call => call[1])).toEqual(ordered);
      gate.release.resolve(); expect((await Promise.all([a, b])).map(result => result.code).sort()).toEqual(["busy", "ok"]);
      expect(memory.sent).toHaveLength(3);
      expect((await getDb().select().from(schema.notificationRuntime))[0]).toMatchObject({ batchOn: clock.toISOString().slice(0, 10), cursor: SCAN_COMPLETE });
    } finally { gate.release.resolve(); if (!unlocked) await release(holder); await Promise.allSettled([a, b]); }
  });

  it.each(["attempted", "budget"] as const)("pre-10:00 retries actual known-zone previous-batch %s mail with the old payload and no new slot", async kind => {
    let at = new Date(clock); at.setUTCHours(23, 55, 0, 0); vi.setSystemTime(at);
    const f = await datedReminderFixture(1, `early-${kind}@example.com`);
    const [initialHome] = await getDb().insert(schema.homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://example.com/pg-home", canonicalUrl: "https://example.com/pg-home", savedByUserId: f.owner.id, addressLine: "1 Private Fixture St", city: "Philadelphia", state: "PA", zip: "19107" }).returning();
    const [home] = await getDb().update(schema.homes).set({ jurisdictionAddressKey: addressKey(initialHome), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(at.getTime()), status: "partial", resolvedAt: at.toISOString() } }).where(eq(schema.homes.id, initialHome.id)).returning();
    const intake = emptyIntake(); intake.contextHomeId = home.id;
    await getDb().update(schema.plans).set({ facts: { intake } }).where(eq(schema.plans.id, f.plan.id));
    vi.spyOn(generationEvidence, "load").mockResolvedValue({ packs: [reviewPack()], checks: [] });
    const [pref] = await getDb().select().from(schema.notificationPreferences).where(eq(schema.notificationPreferences.userId, f.owner.id));
    const group = await getDb().transaction(tx => reminderPolicy.readReminderGroup(tx, pref.id, at));
    expect(group?.opportunities).toMatchObject([{ zone: "America/New_York", lead: 0 }]);
    const deps = { evaluate: (tx: Parameters<typeof reminderPolicy.evaluateReminder>[0], row: Parameters<typeof reminderPolicy.evaluateReminder>[1]) => reminderPolicy.evaluateReminder(tx, row, at), now: () => at, random: () => 0 };
    const envelope = await queueDailyEnvelope(group!, deps); const run = await claimNotificationRun(deps);
    expect(run).not.toBeNull();
    if (kind === "attempted") memory.outcomes.push(new MailFailure("server", 65 * 60_000));
    expect(await dispatchEnvelope(envelope!.id, run!, { ...deps, transport: memory, canDispatch: () => kind !== "budget" })).toBe("pending");
    const [frozen] = await getDb().select().from(schema.notificationDeliveries);
    expect(frozen.firstAttemptAt === null).toBe(kind === "budget");
    const body = renderEnvelope({ id: frozen.id, searchId: group!.searchId, preferenceId: pref.id, batchOn: frozen.batchOn, evaluatedAt: frozen.evaluatedAt!, issuedAt: frozen.signingIssuedAt!, keyVersion: frozen.signingKeyVersion!, counts: frozen.counts!, reminders: true, digest: false, origin: "https://realti.example" });
    const priorSuccess = new Date(at.getTime() - 86400000);
    await getDb().update(schema.notificationRuntime).set({ batchOn: frozen.batchOn, cursor: SCAN_WRAP, lastSuccessAt: priorSuccess });
    at = new Date(at.getTime() + 65 * 60_000); vi.setSystemTime(at);
    const scanning = vi.spyOn(reminderPolicy, "readReminderGroup");
    expect(await runNotificationWorker({ transport: memory, now: () => at })).toMatchObject({ code: "ok", groups: 0, firstAttempts: kind === "budget" ? 1 : 0, attempts: 1, accepted: 1 });
    expect(scanning).not.toHaveBeenCalled(); expect(memory.sent).toHaveLength(1); expect(memory.sent[0]).toMatchObject(body);
    expect((await getDb().select().from(schema.notificationRuntime))[0]).toMatchObject({ batchOn: frozen.batchOn, cursor: SCAN_WRAP, lastSuccessAt: priorSuccess, leaseToken: null });
    expect(await getDb().select().from(schema.notificationDeliveries)).toHaveLength(1);
    expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(kind === "budget" ? 1 : 2);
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
