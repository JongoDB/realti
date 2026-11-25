vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { activeRecipientHash } from "../../lib/email/keys";
import { getMailer, setMailerForTests, type Mailer } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { providerFailure } from "../../lib/email/failure";
import { claimNotificationRun, dispatchEnvelope, queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { stopOptionalEmail } from "../../lib/notifications/preferences";
import { eraseNotificationData } from "../../lib/notifications/data-rights";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "../notifications/fixtures";
import { createHardeningPool } from "./postgres";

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

describe("docs/specs/notifications.md · docs/specs/ci-hardening.md RLT-30 · real Postgres delivery races", () => {
  let pool: Pool;
  let memory: MemoryMailer;
  const released = new WeakSet<PoolClient>();
  const clock = new Date(); clock.setUTCHours(12, 0, 0, 0);
  beforeAll(async () => {
    pool = createHardeningPool();
    const a = await pool.connect(); const b = await pool.connect();
    try {
      expect((await a.query("select pg_backend_pid() as pid")).rows[0].pid).not.toBe((await b.query("select pg_backend_pid() as pid")).rows[0].pid);

    } finally { a.release(); b.release(); }
    // The guarded disposable database persists across files and repeated lane
    // runs. Reuse canonical migrations, matching the Plan completion fixture.
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  });
  beforeEach(async () => {
    await pool.query('truncate table mail_attempts, mail_suppressions, mail_webhook_receipts, notification_runtime, document_grants, step_documents, steps, documents, participants, deals, plans, census_cooldown, offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes, criteria, email_dispatches, invitations, memberships, searches, passkey, session, account, verification cascade');
    await pool.query('delete from "user"');
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "race1", keys: { race1: "synthetic-notification-race-hash-key-1234567" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "race1", keys: { race1: "synthetic-notification-race-unsubscribe-key-1234567" } }));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    memory = new MemoryMailer(); setMailerForTests(memory);
  });
  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(async () => {
    setTestDb(null); setMailerForTests(null);
    // Do not drop public while other suites share its migration journal.
    await pool?.end();
  });
  async function blockedAtLeast(n: number) {
    await vi.waitFor(async () => {
      const { rows } = await pool.query("select count(*)::int as n from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and cardinality(pg_blocking_pids(pid))>0");
      expect(rows[0].n).toBeGreaterThanOrEqual(n);
    }, { timeout: 5000, interval: 10 });
  }
  async function hold(query: string, values: unknown[] = []) {
    const client = await pool.connect();
    released.delete(client);
    try { await client.query("begin"); await client.query(query, values); return client; }
    catch (error) { await cleanupHolder(client); throw error; }
  }
  async function release(client: PoolClient) { try { await client.query("commit"); } finally { released.add(client); client.release(); } }
  async function cleanupHolder(client: PoolClient) {
    if (released.has(client)) return;
    try { await client.query("rollback"); } finally { released.add(client); client.release(); }
  }
  async function queued() {
    const fixture = await envelopeFixture(); const run = await selectedRuntime(clock);
    const deps = { evaluate: fakeEligibility(), transport: memory, now: () => clock };
    const envelope = await queueDailyEnvelope({ ...fixture, userId: fixture.owner.id, batchOn: fixture.batchOn }, deps);
    expect(envelope).not.toBeNull();
    return { fixture, run, deps, envelope: envelope! };
  }

  it("duplicate claims on separate sessions hand off one envelope and commit its reservation before HTTP", async () => {
    const { run, deps, envelope } = await queued(); const gate = gatedTransport(memory);
    const holder = await hold("select id from notification_runtime where id=1 for update");
    const a = dispatchEnvelope(envelope.id, run, { ...deps, transport: gate.transport });
    const b = dispatchEnvelope(envelope.id, run, { ...deps, transport: gate.transport });
    try {
      await blockedAtLeast(2); await release(holder);
      await gate.entered.promise;
      expect(await Promise.race([a, b])).toBe("pending");
      // This observer is a separate backend and can see the committed reservation
      // while the fake provider still holds the HTTP request.
      expect((await pool.query("select count(*)::int as n from mail_attempts")).rows[0].n).toBe(1);
      gate.release.resolve();
      expect((await Promise.all([a, b])).sort()).toEqual(["accepted", "pending"]);
      expect(memory.sent).toHaveLength(1);
    } finally { gate.release.resolve(); await cleanupHolder(holder); }
  });

  it("the shared 100-attempt cap admits exactly one of two writers racing for its last slot", async () => {
    const db = getDb(); const hash = activeRecipientHash("prior@example.com");
    await db.insert(schema.mailAttempts).values(Array.from({ length: 99 }, () => ({ kind: "magic_link", recipientHash: hash.hash, hashKeyVersion: hash.version })));
    await db.insert(schema.notificationRuntime).values({ id: 1 });
    const holder = await hold("select id from notification_runtime where id=1 for update");
    const first = getMailer().send({ kind: "invitation", to: "one@example.com", subject: "synthetic", text: "synthetic" });
    const second = getMailer().send({ kind: "offer", to: "two@example.com", subject: "synthetic", text: "synthetic" });
    const settled = Promise.allSettled([first, second]);
    try {
      await blockedAtLeast(2); await release(holder);
      const outcomes = await settled;
      expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter(r => r.status === "rejected")).toHaveLength(1);
      expect((await pool.query("select count(*)::int as n from mail_attempts")).rows[0].n).toBe(100);
      expect(memory.sent).toHaveLength(1);
    } finally { await cleanupHolder(holder); }
  });
  it("a magic link losing the locked success-cap race cancels its earlier reservation", async () => {
    const email = "limited-race@example.com";
    await getDb().insert(schema.emailDispatches).values(Array.from({ length: 4 }, () => ({ kind: "magic_link", email })));
    const holder = await hold("select pg_advisory_xact_lock(hashtext('magic-link'),hashtext($1))", [email]);
    const sending = deliverMagicLink({ email, url: "https://realti.example/sign-in", token: "synthetic" });
    const settled = Promise.allSettled([sending]);
    try {
      await blockedAtLeast(1);
      expect((await pool.query("select count(*)::int as n from mail_attempts")).rows[0].n).toBe(1);
      // A competing successful delivery commits while holding the existing cap lock.
      await holder.query("insert into email_dispatches(kind,email) values ('magic_link',$1)", [email]);
      await release(holder);
      expect(await settled).toMatchObject([{ status: "rejected", reason: {
        statusCode: 429, body: { code: "email_rate", retryAfter: expect.any(Number) },
      } }]);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(0);
      expect(await getDb().select().from(schema.emailDispatches)).toHaveLength(5);
      expect(memory.sent).toHaveLength(0);
    } finally { await cleanupHolder(holder); await settled; }
  });

  it("two recipient groups racing for the 60th optional envelope cannot consume a 61st slot", async () => {
    const { run, deps, envelope } = await queued();
    const other = await envelopeFixture(1, "second-owner@example.com");
    const second = await queueDailyEnvelope({ ...other, userId: other.owner.id }, deps);
    const hash = activeRecipientHash("prior-recipient@example.com");
    await getDb().insert(schema.mailAttempts).values(Array.from({ length: 59 }, () => ({ kind: "notification", recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: clock })));
    const holder = await hold("select id from notification_runtime where id=1 for update");
    const a = dispatchEnvelope(envelope.id, run, deps); const b = dispatchEnvelope(second!.id, run, deps);
    try {
      await blockedAtLeast(2); await release(holder);
      expect((await Promise.all([a, b])).sort()).toEqual(["accepted", "pending"]);
      const pending = (await getDb().select().from(schema.notificationDeliveries)).find(e => e.state === "pending")!;
      expect(await dispatchEnvelope(pending.id, run, { ...deps, now: () => new Date(clock.getTime() + 1000) })).toBe("pending");
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(60);
      expect(memory.sent).toHaveLength(1);
    } finally { await cleanupHolder(holder); }
  });
  it("the rolling 31-day account cap still applies when yesterday's attempts have left the daily window", async () => {
    const hash = activeRecipientHash("prior-recipient@example.com");
    const prior = new Date(Date.now() - 25 * 3600000);
    await getDb().insert(schema.mailAttempts).values(Array.from({ length: 2999 }, () => ({ kind: "magic_link", recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: prior })));
    await getMailer().send({ kind: "offer", to: "current@example.com", subject: "synthetic", text: "synthetic" });
    await expect(getMailer().send({ kind: "invitation", to: "another@example.com", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "budget" });
    expect(memory.sent).toHaveLength(1);
    expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(3000);
  });
  it("the 1800-envelope rolling monthly ceiling preserves the account's remaining headroom", async () => {
    const { deps, run, envelope } = await queued(); const hash = activeRecipientHash("prior-recipient@example.com");
    const prior = new Date(clock.getTime() - 25 * 3600000);
    await getDb().insert(schema.mailAttempts).values(Array.from({ length: 1800 }, () => ({ kind: "notification", recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: prior })));
    expect(await dispatchEnvelope(envelope.id, run, deps)).toBe("pending");
    expect(memory.sent).toHaveLength(0);
    expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(1800);
  });

  it("an opt-out ahead of final authorization wins the user lock and prevents provider handoff", async () => {
    const { fixture, run, deps, envelope } = await queued();
    const holder = await hold("select user_id from notification_users where user_id=$1 for update", [fixture.owner.id]);
    const stopped = stopOptionalEmail(fixture.owner.id);
    try {
      await blockedAtLeast(1);
      const sending = dispatchEnvelope(envelope.id, run, deps);
      await blockedAtLeast(2); await release(holder);
      await stopped;
      expect(await sending).toBe("skipped");
      expect(memory.sent).toHaveLength(0);
      expect((await pool.query("select count(*)::int as n from mail_attempts")).rows[0].n).toBe(0);
    } finally { await cleanupHolder(holder); }
  });

  it("a delivery deleted while final authorization waits is skipped safely", async () => {
    const { fixture, run, deps, envelope } = await queued();
    const holder = await hold("select user_id from notification_users where user_id=$1 for update", [fixture.owner.id]);
    const sending = dispatchEnvelope(envelope.id, run, deps);
    try {
      await blockedAtLeast(1);
      await pool.query("delete from notification_deliveries where id=$1", [envelope.id]);
      await release(holder);
      expect(await sending).toBe("skipped");
      expect(memory.sent).toHaveLength(0);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(0);
    } finally { await cleanupHolder(holder); }
  });

  it("opt-out completes during handed-off HTTP because no send lock crosses the network", async () => {
    const { fixture, run, deps, envelope } = await queued(); const gate = gatedTransport(memory);
    const sending = dispatchEnvelope(envelope.id, run, { ...deps, transport: gate.transport });
    try {
      await gate.entered.promise;
      await stopOptionalEmail(fixture.owner.id);
      expect((await getDb().select().from(schema.notificationUsers))[0].stopAll).toBe(true);
      gate.release.resolve();
      expect(await sending).toBe("accepted");
      expect(memory.sent).toHaveLength(1);
      expect(await dispatchEnvelope(envelope.id, run, deps)).toBe("accepted");
    } finally { gate.release.resolve(); }
  });

  it("a stale worker cannot finalize or clear a successor's lease, and both HTTP attempts share the frozen key", async () => {
    const { run, deps, envelope } = await queued(); const oldGate = gatedTransport(memory); const nextGate = gatedTransport(memory);
    const old = dispatchEnvelope(envelope.id, run, { ...deps, transport: oldGate.transport });
    try {
      await oldGate.entered.promise;
      await getDb().update(schema.notificationRuntime).set({ generation: 2, leaseExpiresAt: new Date(clock.getTime() - 1), mailLeaseExpiresAt: new Date(clock.getTime() - 1) }).where(eq(schema.notificationRuntime.id, 1));
      await getDb().update(schema.notificationDeliveries).set({ leaseExpiresAt: new Date(clock.getTime() - 1) }).where(eq(schema.notificationDeliveries.id, envelope.id));
      const later = new Date(clock.getTime() + 331_000);
      const successorDeps = { ...deps, now: () => later, transport: nextGate.transport };
      const successor = await claimNotificationRun(successorDeps); expect(successor).not.toBeNull();
      const next = dispatchEnvelope(envelope.id, successor!, successorDeps);
      await nextGate.entered.promise;
      const [claimed] = await getDb().select().from(schema.notificationDeliveries);
      oldGate.release.resolve();
      expect(await old).toBe("stale");
      expect((await getDb().select().from(schema.notificationDeliveries))[0]).toMatchObject({ state: "claimed", leaseToken: claimed.leaseToken, runtimeGeneration: 2 });
      expect((await getDb().select().from(schema.notificationRuntime))[0].mailLeaseToken).toBe(claimed.leaseToken);
      nextGate.release.resolve();
      expect(await next).toBe("accepted");
      expect(memory.sent).toHaveLength(1);
      expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(2);
      expect((await getDb().select().from(schema.notificationDeliveries))[0].attemptCount).toBe(2);
    } finally { oldGate.release.resolve(); nextGate.release.resolve(); }
  });
  it("an unresolved handed-off attempt becomes unknown when a later worker finds it expired", async () => {
    const { deps, run, envelope, fixture } = await queued();
    memory.outcomes.push("unknown");
    expect(await dispatchEnvelope(envelope.id, run, deps)).toBe("pending");
    const laterDeps = { ...deps, now: () => fixture.opportunities[0].expiresAt };
    const nextRun = await claimNotificationRun(laterDeps); expect(nextRun).not.toBeNull();
    expect(await dispatchEnvelope(envelope.id, nextRun!, laterDeps)).toBe("unknown");
    expect((await getDb().select().from(schema.notificationOpportunities))[0].state).toBe("unknown");
  });
  it("account erasure clears provider correlation for core senders while retaining their reservations", async () => {
    const { fixture } = await queued();
    await getMailer().send({ kind: "invitation", to: fixture.owner.email, subject: "synthetic", text: "synthetic" });
    const old = JSON.parse(process.env.MAIL_HASH_KEY!);
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "race2", keys: { ...old.keys, race2: "second-synthetic-race-hash-key-1234567" } }));
    await getMailer().send({ kind: "offer", to: fixture.owner.email, subject: "synthetic", text: "synthetic" });
    await getDb().transaction(tx => eraseNotificationData(tx, { userId: fixture.owner.id }));
    const attempts = await getDb().select().from(schema.mailAttempts);
    expect(attempts).toHaveLength(2);
    expect(attempts.map(a => a.providerId)).toEqual([null, null]);
  });
  it("later quota failures preserve longer and indefinite NOTIFY pauses", async () => {
    const db = getDb(); const later = new Date(Date.now() + 31 * 86400000);
    await db.insert(schema.notificationRuntime).values({ id: 1, pauseReason: "monthly_quota", pausedUntil: later });
    memory.outcomes.push(providerFailure("daily_quota_exceeded", 429, null));
    await expect(getMailer().send({ kind: "invitation", to: "invite@example.com", subject: "synthetic", text: "synthetic" })).rejects.toThrow("daily_quota");
    expect((await db.select().from(schema.notificationRuntime))[0]).toMatchObject({ pauseReason: "monthly_quota", pausedUntil: later });
    await db.update(schema.notificationRuntime).set({ pauseReason: "configuration", pausedUntil: null });
    memory.outcomes.push(providerFailure("monthly_quota_exceeded", 429, null));
    await expect(getMailer().send({ kind: "offer", to: "offer@example.com", subject: "synthetic", text: "synthetic" })).rejects.toThrow("monthly_quota");
    expect((await db.select().from(schema.notificationRuntime))[0]).toMatchObject({ pauseReason: "configuration", pausedUntil: null });
  });
  it("a team Retry-After cannot silently clear a provider quota pause", async () => {
    const { run, deps, envelope } = await queued();
    memory.outcomes.push(providerFailure("daily_quota_exceeded", 429, "1"));
    expect(await dispatchEnvelope(envelope.id, run, deps)).toBe("pending");
    const [runtime] = await getDb().select().from(schema.notificationRuntime);
    expect(runtime.pauseReason).toBe("daily_quota");
    expect(runtime.pausedUntil?.getTime()).toBe(clock.getTime() + 86400000);
    expect(await getDb().select().from(schema.mailAttempts)).toHaveLength(1);
    expect(memory.sent).toHaveLength(0);
  });
});
