vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { setMailerForTests } from "../../lib/email/mailer";
import * as meter from "../../lib/email/meter";
import { evaluateDigest } from "../../lib/notifications/digest";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { claimNotificationRun, dispatchEnvelope, queueDailyEnvelope, type EnvelopeDependencies } from "../../lib/notifications/envelopes";
import { savePreferences } from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { createHardeningPool, hardeningDatabaseUrl } from "./postgres";

// No connection is opened at import. Execute only after exclusive fixture allocation.
const day = 86400000;
const project = "prj_digest_race";
type RuntimeSnapshot = Record<string, unknown>;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

describe("docs/specs/notifications.md — real PG17 digest late-commit and selection races", () => {
  let pool: Pool;
  let memory: MemoryMailer;
  let firstBatch: Date, nextBatch: Date, thirdBatch: Date, firstWindowEnd: Date;
  let eventAt: string, grantAt: string;
  let originalRuntime: RuntimeSnapshot | undefined;
  const users: string[] = [], searches: string[] = [];
  const holders = new Set<PoolClient>();

  beforeAll(async () => {
    hardeningDatabaseUrl();
    pool = createHardeningPool();
    const guard = (await pool.query(`select current_database() as database,current_setting('server_version_num')::integer as version,clock_timestamp() as now`)).rows[0];
    expect(guard.database).toBe("realti_ci_hardening");
    expect(guard.version).toBeGreaterThanOrEqual(170000); expect(guard.version).toBeLessThan(180000);
    // Every injected application clock starts from PostgreSQL's clock, never
    // the process date. Tomorrow at noon keeps first admission in the future.
    const dbNow = guard.now as Date;
    firstBatch = new Date(Date.UTC(dbNow.getUTCFullYear(), dbNow.getUTCMonth(), dbNow.getUTCDate() + 1, 12));
    nextBatch = new Date(firstBatch.getTime() + 7 * day);
    thirdBatch = new Date(firstBatch.getTime() + 14 * day);
    firstWindowEnd = new Date(firstBatch);
    firstWindowEnd.setUTCDate(firstWindowEnd.getUTCDate() - (firstWindowEnd.getUTCDay() + 6) % 7);
    firstWindowEnd.setUTCHours(11, 45, 0, 0);
    eventAt = new Date(firstWindowEnd.getTime() - 1).toISOString().replace(".999Z", ".999999Z");
    grantAt = new Date(firstWindowEnd.getTime() - 21 * day).toISOString().replace(".000Z", ".000001Z");
    const existing = (await pool.query(`select to_regclass('public.notification_runtime') as runtime,
      (select count(*)::integer from pg_catalog.pg_tables where schemaname='public') as public_tables`)).rows[0];
    if (existing.runtime === null) {
      if (existing.public_tables !== 0) throw new Error("digest_fixture_requires_empty_or_complete_schema");
      // Canonical bootstrap is allowed only on the guarded, empty disposable
      // fixture. Never replay installed history without its migration journal.
      await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    }
    const shape = (await pool.query(`select to_regclass('public.search_changes') as journal,
      to_regclass('public.notification_digest_items') as items,to_regclass('public.notification_warning_observations') as observations,
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='notification_runtime' and column_name='capture_protocol') as protocol,
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='notification_preferences' and column_name='digest_access_baseline') as baseline`)).rows[0];
    expect(shape, "digest fixture must contain the complete canonical schema through 0024").toMatchObject({
      journal: "search_changes", items: "notification_digest_items", observations: "notification_warning_observations", protocol: true, baseline: true,
    });
    // JSON timestamps retain PostgreSQL precision when restoring shared runtime
    // metadata. Only this file's household roots and mail attempts are removed.
    originalRuntime = (await pool.query<{ runtime: RuntimeSnapshot }>("select to_jsonb(r) as runtime from notification_runtime r where id=1")).rows[0]?.runtime;
    setTestDb(drizzle(pool, { schema }));
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(grantAt));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", project);
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("NOTIFY_SEND_ENABLED", "true");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.invalid>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid");
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-digest-race-webhook");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "123 Fictional Example Way, Test City, ZZ 00000");
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "digestRace1", keys: { digestRace1: "synthetic-digest-race-hash-key-local-only-1234567" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "digestRace1", keys: { digestRace1: "synthetic-digest-race-unsubscribe-local-only-1234567" } }));
    memory = new MemoryMailer(); setMailerForTests(memory);
    await pool.query("insert into notification_runtime(id) values(1) on conflict do nothing");
    await pool.query(`update notification_runtime set sender_origin='https://realti.example',project_id=$1,generation=1,
      capture_protocol=1,capture_generation=1,capture_started_at=$2::timestamptz,digest_footer_ready=true,
      lease_token=null,lease_expires_at=null,mail_lease_token=null,mail_lease_expires_at=null,
      next_attempt_at=null,paused_until=null,pause_reason=null,hash_key_checks='{}'::jsonb where id=1`, [project, grantAt]);
  });
  afterEach(async () => {
    for (const holder of [...holders]) await release(holder, false);
    if (pool && users.length) await pool.query("delete from mail_attempts where user_id=any($1::text[])", [users]);
    for (const searchId of searches.splice(0)) await pool.query("delete from searches where id=$1", [searchId]);
    for (const userId of users.splice(0)) await pool.query('delete from "user" where id=$1', [userId]);
    if (pool && originalRuntime) {
      const columns = Object.keys(originalRuntime);
      await pool.query(`update notification_runtime as target set ${columns.map(name => `${quote(name)}=saved.${quote(name)}`).join(',')}
        from jsonb_populate_record(null::notification_runtime,$1::jsonb) as saved where target.id=1`, [JSON.stringify(originalRuntime)]);
    } else if (pool) await pool.query("delete from notification_runtime where id=1");
    vi.useRealTimers(); vi.unstubAllEnvs(); setMailerForTests(null);
  });
  afterAll(async () => {
    setTestDb(null); setMailerForTests(null);
    await pool?.end(); if (pool) expect(pool.totalCount).toBe(0);
  });
  async function holder() {
    const client = await pool.connect(); holders.add(client); await client.query("begin"); return client;
  }
  async function release(client: PoolClient, commit: boolean) {
    if (!holders.delete(client)) return;
    try { await client.query(commit ? "commit" : "rollback"); } finally { client.release(); }
  }
  async function fixture() {
    const userId = randomUUID(), createdAt = new Date(grantAt); users.push(userId);
    await getDb().insert(schema.user).values({ id: userId, name: "PRIVATE-ACTOR-CANARY", email: `${userId}@example.invalid`, emailVerified: true, createdAt, updatedAt: createdAt });
    const search = await createSearch(userId, "PRIVATE-SEARCH-CANARY");
    if (!search.ok) throw new Error("digest race search fixture failed"); searches.push(search.searchId);
    await pool.query("update memberships set created_at=$1::timestamptz where search_id=$2 and user_id=$3", [grantAt, search.searchId, userId]);
    expect(await savePreferences(userId, search.searchId, { reminders: false, digest: true, copies: false })).toMatchObject({ ok: true });
    // PostgreSQL keeps real wall time under fake JS dates. These explicit, local
    // fixture grants/consent precede the event; no timestamp is rounded via Date.
    await pool.query("update notification_preferences set digest_enabled_at=$1::timestamptz where search_id=$2 and user_id=$3", [grantAt, search.searchId, userId]);
    expect(await reconcileDigestAccess(userId, search.searchId)).not.toBeNull();
    const [home] = await getDb().insert(schema.homes).values({ searchId: search.searchId, source: "other", sourceUrl: "https://listing.example.invalid/digest-race",
      canonicalUrl: "https://listing.example.invalid/digest-race", addressLine: "PRIVATE-PROPERTY-CANARY", savedByUserId: userId, createdAt }).returning();
    return { userId, searchId: search.searchId, homeId: home.id, eventId: randomUUID() };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  function dependencies(now: Date): EnvelopeDependencies {
    return { digestLifecycle: true, now: () => now, transport: memory,
      evaluate: (tx, opportunity) => evaluateDigest(tx, opportunity, now.toISOString()) };
  }
  function queue(f: Fixture, now: Date) {
    vi.setSystemTime(now);
    return queueDailyEnvelope({ searchId: f.searchId, userId: f.userId, batchOn: now.toISOString().slice(0, 10), opportunities: [], includeDigest: true }, dependencies(now));
  }
  async function insertEvent(db: Pick<PoolClient, "query"> | Pool, f: Fixture) {
    await db.query(`insert into search_changes(id,search_id,kind,origin_id,home_id,actor_user_id,capture_generation,occurred_at)
      values($1,$2,'home.added',$3,$3,$4,1,$5::timestamptz)`, [f.eventId, f.searchId, f.homeId, f.userId, eventAt]);
  }
  async function blockedBy(pid: number, count: number) {
    await vi.waitFor(async () => {
      const rows = (await pool.query<{ pid: number; query: string }>(`with recursive waits(waiter,blocker) as (
        select a.pid,b.pid from pg_stat_activity a cross join lateral unnest(pg_blocking_pids(a.pid)) b(pid) where a.datname=current_database()
        union select w.waiter,b.pid from waits w cross join lateral unnest(pg_blocking_pids(w.blocker)) b(pid)
      ) select distinct a.pid,a.query from pg_stat_activity a join waits w on w.waiter=a.pid
        where a.datname=current_database() and w.blocker=$1 and a.query like '%notification_%'`, [pid])).rows;
      expect(rows).toHaveLength(count); expect(new Set(rows.map(row => row.pid)).size).toBe(count);
    }, { timeout: 1500, interval: 10 });
  }
  async function oneFakeHandoff(f: Fixture, envelopeId: string, now: Date) {
    const deps = dependencies(now), run = await claimNotificationRun(deps); expect(run).not.toBeNull();
    const sending = { ...deps, transport: { async send(mail: Parameters<MemoryMailer["send"]>[0]) {
      expect((await pool.query("select outcome from notification_digest_items where search_id=$1 and user_id=$2 and event_id=$3", [f.searchId, f.userId, f.eventId])).rows).toEqual([{ outcome: "attempted" }]);
      expect((await pool.query("select count(*)::int as n from mail_attempts where envelope_id=$1", [envelopeId])).rows[0].n).toBe(1);
      return memory.send(mail);
    } } };
    expect(await dispatchEnvelope(envelopeId, run!, sending)).toBe("accepted");
    expect(await dispatchEnvelope(envelopeId, run!, sending)).toBe("accepted");
    expect(memory.sent).toHaveLength(1);
    expect(memory.sent[0].idempotencyKey).toBe(envelopeId);
    expect(memory.sent[0].text).not.toMatch(/PRIVATE-SEARCH-CANARY|PRIVATE-ACTOR-CANARY|PRIVATE-PROPERTY-CANARY/);
  }

  it("an uncommitted pre-boundary INSERT missed by the empty weekly evaluation is selected once next week", async () => {
    const f = await fixture(), writer = await holder();
    try {
      await writer.query("select pg_advisory_xact_lock_shared(104,56)");
      const writerPid = (await writer.query("select pg_backend_pid() as pid")).rows[0].pid;
      await insertEvent(writer, f);
      expect((await writer.query("select id from search_changes where id=$1", [f.eventId])).rows).toHaveLength(1);
      expect((await pool.query("select pg_backend_pid() as pid")).rows[0].pid).not.toBe(writerPid);
      expect((await pool.query("select id from search_changes where id=$1", [f.eventId])).rows).toEqual([]);
      // Queue commits its empty weekly identity while the source transaction is
      // still open. No sleep or simulated visibility replaces this MVCC proof.
      expect(await queue(f, firstBatch)).toBeNull();
      expect((await pool.query("select kind,state,window_end from notification_opportunities where search_id=$1 and user_id=$2", [f.searchId, f.userId])).rows)
        .toEqual([{ kind: "digest", state: "skipped", window_end: firstWindowEnd }]);
      expect((await pool.query("select id from notification_deliveries where search_id=$1", [f.searchId])).rows).toEqual([]);
      expect((await pool.query("select event_id from notification_digest_items where search_id=$1", [f.searchId])).rows).toEqual([]);
      expect((await pool.query("select id from search_changes where id=$1", [f.eventId])).rows).toEqual([]);
      await release(writer, true);
      expect(await queue(f, firstBatch)).toBeNull();
      const next = await queue(f, nextBatch); expect(next).not.toBeNull();
      expect(next?.counts).toMatchObject({ digest: { homes: 1 }, digestEarlier: { homes: 1 } });
      expect((await pool.query(`select source,event_id,envelope_id,to_char(occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at
        from notification_digest_items where search_id=$1 and user_id=$2`, [f.searchId, f.userId])).rows)
        .toEqual([{ source: "search_changes", event_id: f.eventId, envelope_id: next!.id, occurred_at: eventAt }]);
      await oneFakeHandoff(f, next!.id, nextBatch);
      expect(memory.sent[0].text).toContain("Earlier changes not yet reported");
      expect(await queue(f, thirdBatch)).toBeNull();
      expect((await pool.query("select source,event_id,outcome from notification_digest_items where search_id=$1 and user_id=$2", [f.searchId, f.userId])).rows)
        .toEqual([{ source: "search_changes", event_id: f.eventId, outcome: "accepted" }]);
      expect(memory.sent).toHaveLength(1);
    } finally { await release(writer, false); }
  });

  it.each(["runtime", "user"] as const)("duplicate queue writers serialize behind the actual %s lock into one envelope and source key", async kind => {
    const f = await fixture(); await insertEvent(pool, f);
    const lock = await holder();
    await lock.query(kind === "runtime" ? "select id from notification_runtime where id=1 for update" : "select user_id from notification_users where user_id=$1 for update", kind === "runtime" ? [] : [f.userId]);
    const pid = (await lock.query("select pg_backend_pid() as pid")).rows[0].pid;
    const first = queue(f, firstBatch), second = queue(f, firstBatch);
    const settled = Promise.all([first, second]); void settled.catch(() => {});
    try {
      await blockedBy(pid, 2);
      await release(lock, true);
      const results = await settled;
      expect(results[0]?.id).toBeTruthy(); expect(results[1]?.id).toBe(results[0]!.id);
      const envelopeId = results[0]!.id;
      expect((await pool.query("select id from notification_deliveries where search_id=$1 and user_id=$2", [f.searchId, f.userId])).rows).toEqual([{ id: envelopeId }]);
      expect((await pool.query("select source,event_id,envelope_id from notification_digest_items where search_id=$1 and user_id=$2", [f.searchId, f.userId])).rows)
        .toEqual([{ source: "search_changes", event_id: f.eventId, envelope_id: envelopeId }]);
      expect((await pool.query("select id from notification_opportunities where search_id=$1 and user_id=$2 and kind='digest'", [f.searchId, f.userId])).rows).toHaveLength(1);
      await oneFakeHandoff(f, envelopeId, firstBatch);
    } finally { await release(lock, false); await Promise.allSettled([first, second]); }
  });

  it("waits past admission's lock timeout to refund the unused reservation after the runtime holder releases", async () => {
    const f = await fixture(); await insertEvent(pool, f);
    const envelope = await queue(f, firstBatch); expect(envelope).not.toBeNull();
    const deps = dependencies(firstBatch), run = await claimNotificationRun(deps); expect(run).not.toBeNull();
    const lock = await holder(), holderPid = (await lock.query("select pg_backend_pid() as pid")).rows[0].pid;
    let locked!: () => void;
    const acquired = new Promise<void>(resolve => { locked = resolve; });
    let lockQuery: Promise<unknown> | undefined;
    const reserve = meter.reserveMailAttempt;
    const spy = vi.spyOn(meter, "reserveMailAttempt").mockImplementation(async (...args) => {
      const attempt = await reserve(...args);
      if (args[1].envelopeId === envelope!.id) {
        const claimPid = (await args[0].execute<{ pid: number }>((await import("drizzle-orm")).sql`select pg_backend_pid() as pid`)).rows[0].pid;
        lockQuery = lock.query("select id from notification_runtime where id=1 for update").then(locked);
        void lockQuery.catch(() => {});
        // Queue the holder before allowing the claim to commit. Admission must
        // then wait behind this actual row lock, rather than a simulated error.
        await vi.waitFor(async () => {
          const blockers = (await pool.query("select pg_blocking_pids($1) as pids", [holderPid])).rows[0].pids;
          expect(blockers).toContain(claimPid);
        }, { timeout: 1500, interval: 10 });
      }
      return attempt;
    });
    let settled = false;
    const sending = dispatchEnvelope(envelope!.id, run!, deps).then(
      state => { settled = true; return { state }; },
      error => { settled = true; const failure = error as { code?: string; cause?: { code?: string } };
        return { error: failure.code ?? failure.cause?.code ?? "unexpected" }; },
    );
    try {
      await acquired;
      const waiting = async () => (await pool.query<{ pid: number; transaction: string }>(`
        select a.pid,a.xact_start::text as transaction from pg_stat_activity a
        where a.datname=current_database() and $1=any(pg_blocking_pids(a.pid))
          and a.query like '%notification_runtime%'`, [holderPid])).rows;
      let admission!: { pid: number; transaction: string };
      await vi.waitFor(async () => {
        const rows = await waiting(); expect(rows).toHaveLength(1); admission = rows[0];
      }, { timeout: 1500, interval: 10 });
      const frozen = (await pool.query(`select signing_issued_at,signing_key_version,fingerprint,counts from notification_deliveries where id=$1`, [envelope!.id])).rows[0];
      let cleanup!: { pid: number; transaction: string };
      // The next blocked transaction is the cleanup, after admission's real 2 s
      // lock timeout and rollback. Backend reuse does not confuse this barrier.
      await vi.waitFor(async () => {
        const rows = await waiting();
        const next = rows.find(row => row.transaction !== admission.transaction);
        expect(next).toBeDefined(); cleanup = next!;
      }, { timeout: 3500, interval: 10 });
      expect(cleanup.transaction).not.toBe(admission.transaction);
      // Hold cleanup beyond the old 2 s lock timeout, but comfortably inside
      // its retained 5 s statement timeout. PostgreSQL controls this wall time.
      await pool.query("select pg_sleep(2.2)");
      const waitedUntilRelease = !settled;
      await release(lock, true);
      const result = await sending;
      const attempts = (await pool.query("select outcome from mail_attempts where envelope_id=$1", [envelope!.id])).rows;
      const delivery = (await pool.query(`select state,attempt_count,first_attempt_at,lease_token,lease_expires_at,
        signing_issued_at,signing_key_version,fingerprint,counts from notification_deliveries where id=$1`, [envelope!.id])).rows[0];
      const runtime = (await pool.query("select mail_lease_token,mail_lease_expires_at from notification_runtime where id=1")).rows[0];
      const items = (await pool.query("select event_id,outcome,attempted_at from notification_digest_items where envelope_id=$1", [envelope!.id])).rows;
      expect({ waitedUntilRelease, result, attempts, runtime, delivery, items }).toMatchObject({
        waitedUntilRelease: true, result: { state: "pending" }, attempts: [],
        runtime: { mail_lease_token: null, mail_lease_expires_at: null },
        delivery: { state: "pending", attempt_count: 0, first_attempt_at: null, lease_token: null, lease_expires_at: null, ...frozen },
        items: [{ event_id: f.eventId, outcome: "selected", attempted_at: null }],
      });
      expect(memory.sent).toHaveLength(0);
      expect((await pool.query("select attempted_at from notification_opportunities where envelope_id=$1", [envelope!.id])).rows)
        .toEqual([{ attempted_at: null }]);
    } finally {
      spy.mockRestore(); await release(lock, false); await lockQuery; await sending;
    }
  });
});
