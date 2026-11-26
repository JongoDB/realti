import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { clearVote, setVote } from "../../lib/homes/collaborate";
import * as capture from "../../lib/notifications/capture";
import { createSearch } from "../../lib/searches/create-search";
import { baselineNotificationCapture } from "../../scripts/baseline-notification-capture";
import type { SqlConnection } from "../../scripts/deal-schema-support";
import { captureLogStreams } from "../helpers/log-streams";
import { createHardeningPool, hardeningDatabaseUrl } from "./postgres";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(yes => { resolve = yes; });
  return { promise, resolve };
}

function sqlConnection(client: PoolClient, beforeCommit?: () => Promise<void>): SqlConnection {
  return {
    async query<T>(text: string, values?: unknown[]) {
      if (text.trim().toUpperCase() === "COMMIT") await beforeCommit?.();
      const result = await client.query(text, values);
      return { rows: result.rows as T[] };
    },
  };
}

type RuntimeCapture = { capture_protocol: number | null; capture_generation: number | null; capture_started_at: string | null };

describe("docs/specs/notifications.md — PG17 capture cutover and absent vote-pair races", () => {
  let pool: Pool;
  let originalRuntime: RuntimeCapture | undefined;
  const users: string[] = [], searches: string[] = [];

  beforeAll(async () => {
    hardeningDatabaseUrl();
    pool = createHardeningPool();
    const target = await pool.query(`select current_database() as database,
      current_setting('server_version_num')::integer as version`);
    expect(target.rows[0].database).toBe("realti_ci_hardening");
    expect(target.rows[0].version).toBeGreaterThanOrEqual(170000);
    expect(target.rows[0].version).toBeLessThan(180000);
    const existing = await pool.query(`select to_regclass('public.notification_runtime') as runtime,
      (select count(*)::integer from pg_catalog.pg_tables where schemaname='public') as public_tables`);
    if (existing.rows[0].runtime === null) {
      if (existing.rows[0].public_tables !== 0) throw new Error("capture_fixture_requires_empty_or_complete_schema");
      // Only a brand-new guarded local fixture may bootstrap canonical history.
      // An installed fixture without a migration journal must never replay it.
      await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    }
    const { rows } = await pool.query(`select
      to_regclass('public.search_changes') as journal,
      exists(select 1 from information_schema.columns where table_schema='public'
        and table_name='notification_runtime' and column_name='capture_protocol') as capture_schema`);
    expect(rows[0], "capture fixture must have the complete canonical schema through 0024").toMatchObject({ journal: "search_changes", capture_schema: true });
    originalRuntime = (await pool.query<RuntimeCapture>(`select capture_protocol,capture_generation,
      to_char(capture_started_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as capture_started_at
      from notification_runtime where id=1`)).rows[0];
    setTestDb(drizzle(pool, { schema }));
  });

  beforeEach(async () => {
    await pool.query("insert into notification_runtime(id) values(1) on conflict do nothing");
    await pool.query("update notification_runtime set capture_protocol=null,capture_generation=null,capture_started_at=null where id=1");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    // Only this file's fixture roots and the three capture fields are changed.
    for (const id of searches.splice(0)) await pool.query("delete from searches where id=$1", [id]);
    for (const id of users.splice(0)) await pool.query('delete from "user" where id=$1', [id]);
    if (originalRuntime) await pool.query(`update notification_runtime
      set capture_protocol=$1,capture_generation=$2,capture_started_at=$3::timestamptz where id=1`,
    [originalRuntime.capture_protocol, originalRuntime.capture_generation, originalRuntime.capture_started_at]);
    else await pool.query("delete from notification_runtime where id=1");
  });

  afterAll(async () => {
    setTestDb(null);
    await pool?.end();
    if (pool) expect(pool.totalCount).toBe(0);
  });

  async function fixture() {
    const actor = randomUUID(), email = `${actor}@example.com`, now = new Date();
    users.push(actor);
    await getDb().insert(schema.user).values({ id: actor, name: "PRIVATE-VOTER-CANARY", email,
      emailVerified: true, createdAt: now, updatedAt: now });
    const search = await createSearch(actor, "PRIVATE-SEARCH-CANARY");
    if (!search.ok) throw new Error("capture race fixture search failed");
    searches.push(search.searchId);
    return { actor, email, searchId: search.searchId };
  }

  function save(f: Awaited<ReturnType<typeof fixture>>, index: 1 | 2 = 1) {
    return saveHome(f.actor, f.searchId, {
      url: `https://www.zillow.com/homedetails/Capture-fixture/${15067793 + index}_zpid/`,
      facts: { addressLine: `PRIVATE-ADDRESS-CANARY-${index}`, beds: 3, summary: "PRIVATE-HOME-CANARY" },
    });
  }

  async function blockedBy(holder: number, expected: number, queryFragment: string) {
    // Row-lock waiters may queue behind each other. Follow blockers transitively
    // so all 31 must lead back to the actual home holder, not a timer assertion.
    await vi.waitFor(async () => {
      const { rows } = await pool.query<{ pid: number; query: string }>(`with recursive waits(waiter,blocker) as (
        select a.pid,b.pid from pg_stat_activity a cross join lateral unnest(pg_blocking_pids(a.pid)) b(pid)
          where a.datname=current_database()
        union
        select w.waiter,b.pid from waits w cross join lateral unnest(pg_blocking_pids(w.blocker)) b(pid)
      ) select distinct a.pid,a.query from pg_stat_activity a join waits w on w.waiter=a.pid
        where a.datname=current_database() and w.blocker=$1 and a.query like $2`, [holder, `%${queryFragment}%`]);
      expect(rows).toHaveLength(expected);
      expect(new Set(rows.map(row => row.pid)).size).toBe(expected);
      for (const row of rows) expect(row.pid).not.toBe(holder);
    }, { timeout: 1500, interval: 10 });
  }

  async function journal(searchId: string) {
    return (await pool.query("select * from search_changes where search_id=$1 order by occurred_at,id", [searchId])).rows;
  }

  it("an actual pre-baseline writer holds the shared barrier until commit, then the next writer journals generation one", async () => {
    const f = await fixture(), gate = deferred();
    const original = capture.captureBarrier;
    let entered = false, writerPid = 0, first = true;
    vi.spyOn(capture, "captureBarrier").mockImplementation(async tx => {
      const state = await original(tx);
      if (first) {
        first = false;
        const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        writerPid = rows[0].pid;
        expect(state).toBeNull();
        entered = true;
        await gate.promise;
      }
      return state;
    });
    const client = await pool.connect();
    const writing = save(f); void writing.catch(() => {});
    let baselining: ReturnType<typeof baselineNotificationCapture> | undefined;
    try {
      await vi.waitFor(() => expect(entered).toBe(true), { timeout: 1500, interval: 10 });
      baselining = baselineNotificationCapture(sqlConnection(client), { mode: "start", expectedGeneration: 0, writersDrained: true });
      void baselining.catch(() => {});
      await blockedBy(writerPid, 1, "pg_advisory_xact_lock(104,56)");
      expect(await journal(f.searchId)).toEqual([]);
      gate.resolve();
      const before = await writing;
      expect(before.ok).toBe(true);
      const baseline = await baselining;
      expect(baseline).toMatchObject({ active: true, generation: 1, changed: true });
      expect(baseline.startedAt).toMatch(/\.\d{6}Z$/);
      expect(await journal(f.searchId)).toEqual([]);
      if (!before.ok) throw new Error("pre-baseline writer failed");
      expect((await pool.query("select created_at <= $2::timestamptz as before from homes where id=$1", [before.homeId, baseline.startedAt])).rows[0].before).toBe(true);
      const after = await save(f, 2);
      expect(after.ok).toBe(true); if (!after.ok) throw new Error("post-baseline writer failed");
      expect(await journal(f.searchId)).toEqual([expect.objectContaining({ kind: "home.added", home_id: after.homeId, origin_id: after.homeId, capture_generation: 1 })]);
    } finally {
      gate.resolve();
      await Promise.allSettled([writing, ...(baselining ? [baselining] : [])]);
      client.release();
    }
  });

  it("an actual writer blocked behind the baseline's exclusive barrier observes the committed generation without a capture gap", async () => {
    const f = await fixture(), gate = deferred(), client = await pool.connect();
    const pid = (await client.query("select pg_backend_pid() as pid")).rows[0].pid as number;
    let beforeCommit = false;
    const baselining = baselineNotificationCapture(sqlConnection(client, async () => {
      beforeCommit = true;
      await gate.promise;
    }), { mode: "start", expectedGeneration: 0, writersDrained: true });
    void baselining.catch(() => {});
    let writing: ReturnType<typeof save> | undefined;
    try {
      await vi.waitFor(() => expect(beforeCommit).toBe(true), { timeout: 1500, interval: 10 });
      // The new runtime state is uncommitted while the exclusive lock is held.
      expect((await pool.query("select capture_protocol from notification_runtime where id=1")).rows[0].capture_protocol).toBeNull();
      writing = save(f); void writing.catch(() => {});
      await blockedBy(pid, 1, "pg_advisory_xact_lock_shared(104,56)");
      expect(await journal(f.searchId)).toEqual([]);
      gate.resolve();
      const baseline = await baselining, result = await writing;
      expect(baseline).toMatchObject({ active: true, generation: 1 });
      expect(result.ok).toBe(true); if (!result.ok) throw new Error("post-cutover writer failed");
      expect(await journal(f.searchId)).toEqual([expect.objectContaining({ kind: "home.added", home_id: result.homeId, capture_generation: 1 })]);
      expect((await pool.query("select occurred_at >= $2::timestamptz as after from search_changes where search_id=$1", [f.searchId, baseline.startedAt])).rows[0].after).toBe(true);
    } finally {
      gate.resolve();
      await Promise.allSettled([baselining, ...(writing ? [writing] : [])]);
      client.release();
    }
  });

  it("31 actual same-value votes serialize on the home even for an absent pair and reuse one opaque key through clear and restore", async () => {
    const f = await fixture(), result = await save(f);
    if (!result.ok) throw new Error("vote home fixture failed");
    const baselineClient = await pool.connect();
    try { await baselineNotificationCapture(sqlConnection(baselineClient), { mode: "start", expectedGeneration: 0, writersDrained: true }); }
    finally { baselineClient.release(); }
    expect(await getDb().select().from(schema.votes).where(eq(schema.votes.homeId, result.homeId))).toEqual([]);
    const holder = await pool.connect();
    await holder.query("begin");
    await holder.query("select id from homes where id=$1 for update", [result.homeId]);
    const holderPid = (await holder.query("select pg_backend_pid() as pid")).rows[0].pid as number;
    const output = captureLogStreams();
    let held = true;
    const jobs = Array.from({ length: 31 }, () => setVote(f.actor, f.searchId, result.homeId, { vote: "yes", note: "PRIVATE-VOTE-NOTE-CANARY" }));
    const settled = Promise.allSettled(jobs);
    try {
      await blockedBy(holderPid, 31, 'from "homes"');
      expect(await journal(f.searchId)).toEqual([]);
      await holder.query("commit"); holder.release(); held = false;
      const outcomes = await settled;
      expect(outcomes).toHaveLength(31);
      expect(outcomes.every(row => row.status === "fulfilled" && row.value.ok)).toBe(true);
      const first = await journal(f.searchId);
      expect(first).toEqual([expect.objectContaining({ kind: "vote.changed", home_id: result.homeId, capture_generation: 1 })]);
      expect(first[0].vote_subject_key).toMatch(/^[0-9a-f-]{36}$/);
      expect(first[0].vote_subject_key).not.toBe(f.actor);
      expect(first[0].origin_id).not.toBe(f.actor);
      expect(await clearVote(f.actor, f.searchId, result.homeId)).toEqual({ ok: true });
      expect(await clearVote(f.actor, f.searchId, result.homeId)).toEqual({ ok: true });
      expect(await setVote(f.actor, f.searchId, result.homeId, { vote: "yes", note: "PRIVATE-VOTE-NOTE-CANARY" })).toEqual({ ok: true });
      const all = await journal(f.searchId);
      expect(all).toHaveLength(3);
      expect(new Set(all.map(row => row.vote_subject_key))).toEqual(new Set([first[0].vote_subject_key]));
      expect(new Set(all.map(row => row.origin_id)).size).toBe(3);
      expect((await getDb().select().from(schema.votes).where(eq(schema.votes.homeId, result.homeId)))[0]).toMatchObject({ vote: "yes", note: "PRIVATE-VOTE-NOTE-CANARY" });
      const captured = JSON.stringify(all) + output.lines().join("\n");
      for (const privateValue of [f.email, "PRIVATE-VOTER-CANARY", "PRIVATE-VOTE-NOTE-CANARY", "PRIVATE-ADDRESS-CANARY", "PRIVATE-HOME-CANARY"]) expect(captured).not.toContain(privateValue);
      for (const row of all) for (const key of ["vote", "choice", "note", "email", "name", "voter", "payload"]) expect(row).not.toHaveProperty(key);
      expect(output.lines().join("\n")).not.toMatch(/"(?:vote|choice|note|email|name|voter)"\s*:/);
    } finally {
      if (held) { await holder.query("rollback"); holder.release(); }
      await settled;
      output.restore();
    }
  });
});
