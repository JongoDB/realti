import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { createLimitStore } from "../../lib/rate-limits";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

const context = vi.hoisted(() => ({ current: null as AsyncLocalStorage<AppDatabase> | null }));
vi.mock("../../lib/db/client", async importOriginal => {
  const original = await importOriginal<typeof import("../../lib/db/client")>();
  return { ...original, getDb: () => context.current?.getStore() ?? original.getDb() };
});

describe("docs/specs/ci-hardening.md · RLT-30 persistent limits", () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createHardeningPool();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
    context.current = new AsyncLocalStorage<AppDatabase>();
  });
  beforeEach(async () => {
    await pool.query('truncate searches cascade');
    await pool.query('delete from "user"');
    await pool.query("truncate auth_rate_limits, request_limit_events");
  });
  afterAll(async () => { context.current = null; setTestDb(null); await pool?.end(); });

  it("31 independent instances admit exactly 30 concurrent hourly listing attempts", async () => {
    const fixture = await commandFixture();
    await pool.query("update homes set source='zillow',source_url='https://www.zillow.com/homedetails/1-Main-St-Austin-TX-78701/1_zpid/' where id=$1", [fixture.home.id]);
    const clients: PoolClient[] = [];
    try {
      for (let i = 0; i < 31; i++) clients.push(await pool.connect());
      const pids = await Promise.all(clients.map(async client => (await client.query("select pg_backend_pid() as pid")).rows[0].pid));
      expect(new Set(pids).size).toBe(31);
      const observerPid = (await pool.query("select pg_backend_pid() as pid")).rows[0].pid;
      expect(new Set([...pids, observerPid]).size).toBe(32);
      let release!: () => void;
      const barrier = new Promise<void>(resolve => { release = resolve; });
      const fetchPage = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
      const pending = clients.map(client => context.current!.run(drizzle(client, { schema }), async () => {
        await barrier;
        return refreshListingPhotos(fixture.people.buyer, fixture.search.id, fixture.home.id, fetchPage);
      }));
      release();
      const results = await Promise.all(pending);
      expect(fetchPage).toHaveBeenCalledTimes(30);
      expect(results.filter(result => result.ok)).toHaveLength(30);
      expect(results.filter(result => !result.ok)).toEqual([expect.objectContaining({ code: "listing_read_rate" })]);
    } finally { for (const client of clients) client.release(); }
  });

  it("HTTP first insertion and increments are atomic across instances and survive restart", async () => {
    const key = "192.0.2.143|/sign-in/email-otp";
    const clients: PoolClient[] = [];
    try {
      for (let i = 0; i < 31; i++) clients.push(await pool.connect());
      const instances = clients.map(client => createLimitStore(drizzle(client, { schema }), "test-auth-secret"));
      let release!: () => void;
      const barrier = new Promise<void>(resolve => { release = resolve; });
      const pending = instances.map(async instance => { await barrier; return instance.consume(key, { max: 3, window: 60 }); });
      release();
      const results = await Promise.all(pending);
      expect(results.filter(result => result.allowed)).toHaveLength(3);
      expect(results.filter(result => !result.allowed)).toHaveLength(28);
      const [before] = (await pool.query("select * from auth_rate_limits")).rows;
      expect(before.count).toBe(3);
      const restarted = createLimitStore(drizzle(clients[0], { schema }), "test-auth-secret");
      expect(await restarted.consume(key, { max: 3, window: 60 })).toMatchObject({ allowed: false, retryAfter: expect.any(Number) });
      const [after] = (await pool.query("select * from auth_rate_limits")).rows;
      expect(after).toEqual(before); // Denials never move the activity window.
      await pool.query("update auth_rate_limits set last_accepted_at=now()-interval '2 minutes',expires_at=now()-interval '1 minute'");
      expect(await restarted.consume(key, { max: 3, window: 60 })).toEqual({ allowed: true, retryAfter: null });
      expect((await pool.query("select count from auth_rate_limits")).rows).toEqual([{ count: 1 }]);
    } finally { for (const client of clients) client.release(); }
  });

  it("both rolling listing quotas must release capacity and denied attempts add no event", async () => {
    const instance = createLimitStore(drizzle(pool, { schema }), "test-auth-secret");
    await pool.query(`insert into request_limit_events (id,scope,subject_key,created_at)
      select gen_random_uuid(),'listing_read','opaque-member',now()-interval '2 hours' from generate_series(1,70)`);
    await pool.query(`insert into request_limit_events (id,scope,subject_key,created_at)
      select gen_random_uuid(),'listing_read','opaque-member',now() from generate_series(1,30)`);
    const denied = await instance.reserve("listing_read", "opaque-member");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThan(21 * 3600);
    expect(denied.retryAfter).toBeLessThanOrEqual(22 * 3600);
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(100);
    await pool.query("update request_limit_events set created_at=now()-interval '25 hours'");
    expect(await createLimitStore(drizzle(pool, { schema }), "test-auth-secret").reserve("listing_read", "opaque-member"))
      .toEqual({ allowed: true, retryAfter: null });
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(1);
  });

  it("HMACs complete normalized auth keys before SQL parameters and prunes every storage family", async () => {
    const queries: { query: string; params: unknown[] }[] = [];
    const db = drizzle(pool, { schema, logger: { logQuery: (query, params) => { queries.push({ query, params }); } } });
    const instance = createLimitStore(db, "test-auth-secret");
    const ip = "192.0.2.143";
    const email = "household-canary@example.com";
    await instance.consume(`${ip}|/get-session`, { max: 100, window: 60 });
    await instance.reserve("magic_link_request", `  ${email.toUpperCase()}  `);
    await instance.reserve("sign_in_code", email);
    const rows = await pool.query("select * from auth_rate_limits");
    const events = await pool.query("select * from request_limit_events order by scope");
    expect(rows.rows).toHaveLength(1);
    expect(events.rows).toHaveLength(2);
    expect(rows.rows[0].key_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(events.rows[0].subject_key).toMatch(/^[a-f0-9]{64}$/);
    expect(events.rows[0].subject_key).not.toBe(events.rows[1].subject_key);
    const bytes = JSON.stringify({ queries, rows: rows.rows, events: events.rows });
    expect(bytes).not.toContain(ip);
    expect(bytes.toLowerCase()).not.toContain(email);
    await pool.query("update auth_rate_limits set expires_at=now()-interval '1 second'");
    await pool.query("update request_limit_events set created_at=now()-interval '61 minutes'");
    await pool.query(`insert into request_limit_events (id,scope,subject_key,created_at)
      values (gen_random_uuid(),'listing_read','expired-member',now()-interval '25 hours')`);
    await instance.consume("no-trusted-ip|/get-session", { max: 100, window: 60 });
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from auth_rate_limits")).rows[0].n).toBe(1);
  });

  it.each([
    { max: 10, window: 3600 }, { max: 20, window: 600 }, { max: 100, window: 60 },
  ])("races the HTTP $max/$window threshold from separate instances", async rule => {
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const pending = Array.from({ length: rule.max + 1 }, async () => {
      const store = createLimitStore(drizzle(pool, { schema }), "test-auth-secret");
      await barrier;
      return store.consume("192.0.2.144|/synthetic-endpoint", rule);
    });
    release();
    const outcomes = await Promise.all(pending);
    expect(outcomes.filter(result => result.allowed)).toHaveLength(rule.max);
    expect(outcomes.filter(result => !result.allowed)).toEqual([{ allowed: false, retryAfter: expect.any(Number) }]);
    expect((await pool.query("select count from auth_rate_limits")).rows).toEqual([{ count: rule.max }]);
  });

  it.each(["magic_link_request", "sign_in_code"] as const)("races the %s email threshold and preserves rolling expiry", async scope => {
    const outcomes = await Promise.all(Array.from({ length: 11 }, () =>
      createLimitStore(drizzle(pool, { schema }), "test-auth-secret").reserve(scope, " RACE@Example.com ")));
    expect(outcomes.filter(result => result.allowed)).toHaveLength(10);
    expect(outcomes.filter(result => !result.allowed)).toHaveLength(1);
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(10);
    await pool.query("update request_limit_events set created_at=now()-interval '61 minutes'");
    expect(await createLimitStore(drizzle(pool, { schema }), "test-auth-secret").reserve(scope, "race@example.com"))
      .toEqual({ allowed: true, retryAfter: null });
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(1);
  });

  it("races the hundredth daily listing reservation without spending denied attempts", async () => {
    await pool.query(`insert into request_limit_events (id,scope,subject_key,created_at)
      select gen_random_uuid(),'listing_read','opaque-member',now()-interval '2 hours' from generate_series(1,99)`);
    const outcomes = await Promise.all(Array.from({ length: 31 }, () =>
      createLimitStore(drizzle(pool, { schema }), "test-auth-secret").reserve("listing_read", "opaque-member")));
    expect(outcomes.filter(result => result.allowed)).toHaveLength(1);
    expect(outcomes.filter(result => !result.allowed)).toHaveLength(30);
    expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(100);
  });

  it("expiry cleanup cannot deadlock a consumer already holding its bucket advisory lock", async () => {
    const key = "192.0.2.150|/get-session";
    await createLimitStore(drizzle(pool, { schema }), "test-auth-secret").consume(key, { max: 100, window: 3600 });
    const first = await pool.connect();
    const second = await pool.connect();
    const firstPid = (await first.query("select pg_backend_pid() as pid")).rows[0].pid;
    const secondPid = (await second.query("select pg_backend_pid() as pid")).rows[0].pid;
    let release!: () => void;
    let acquired!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const query = first.query.bind(first);
    // Pause after A obtains its real advisory lock and before it reads/updates the row.
    first.query = (async (...args: unknown[]) => {
      const statement = args[0] as string | { text: string };
      const text = typeof statement === "string" ? statement : statement.text;
      if (/select count, expires_at/.test(text)) { acquired(); await barrier; }
      return Reflect.apply(query, first, args);
    }) as typeof first.query;
    const one = createLimitStore(drizzle(first, { schema }), "test-auth-secret").consume(key, { max: 100, window: 3600 });
    let two: Promise<{ allowed: boolean; retryAfter: number | null }> | undefined;
    try {
      await locked;
      // Deterministically cross expiry without a wall-clock sleep.
      await pool.query("update auth_rate_limits set expires_at=now()-interval '1 second'");
      two = createLimitStore(drizzle(second, { schema }), "test-auth-secret").consume(key, { max: 100, window: 3600 });
      await vi.waitFor(async () => {
        expect((await pool.query("select pg_blocking_pids($1) as blockers", [secondPid])).rows[0].blockers).toContain(firstPid);
      }, { timeout: 5000, interval: 10 });
      release();
      expect(await Promise.allSettled([one, two])).toEqual([
        { status: "fulfilled", value: { allowed: true, retryAfter: null } },
        { status: "fulfilled", value: { allowed: true, retryAfter: null } },
      ]);
    } finally {
      release();
      await Promise.allSettled([one, ...(two ? [two] : [])]);
      first.query = query;
      first.release(); second.release();
    }
  });

  it("bounds each actual cleanup predicate with its timestamp index", async () => {
    const statements: { query: string; params: unknown[] }[] = [];
    const db = drizzle(pool, { schema, logger: { logQuery: (query, params) => { statements.push({ query, params }); } } });
    await createLimitStore(db, "test-auth-secret").consume("no-trusted-ip|/get-session", { max: 100, window: 60 });
    const cleanup = statements.filter(statement => statement.query.startsWith("delete from"));
    expect(cleanup).toHaveLength(3);
    function indexConditions(value: unknown): string[] {
      if (Array.isArray(value)) return value.flatMap(indexConditions);
      if (value === null || typeof value !== "object") return [];
      return Object.entries(value).flatMap(([key, child]) => key === "Index Cond" && typeof child === "string" ? [child] : indexConditions(child));
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Tiny fixtures normally favor heap scans; this proves index eligibility,
      // including the timestamp bound, rather than forcing the production plan.
      await client.query("set local enable_seqscan=off");
      for (const statement of cleanup) {
        const plan = await client.query(`explain (format json, costs off) ${statement.query}`, statement.params);
        const column = statement.query.includes("auth_rate_limits") ? "expires_at" : "created_at";
        expect(indexConditions(plan.rows[0]["QUERY PLAN"]).some(condition => condition.includes(column))).toBe(true);
      }
    } finally { await client.query("rollback"); client.release(); }
  });

  it.each(["HTTP", "listing"])("bounds a held %s advisory lock and fails closed without a reservation", async kind => {
    const key = "192.0.2.160|/get-session";
    let lockKey = "request-limit:listing_read:opaque-member";
    if (kind === "HTTP") {
      await createLimitStore(drizzle(pool, { schema }), "test-auth-secret").consume(key, { max: 100, window: 3600 });
      lockKey = `auth-http-limit:${(await pool.query("select key_hash from auth_rate_limits")).rows[0].key_hash}`;
    }
    const holder = await pool.connect();
    const consumer = await pool.connect();
    const holderPid = (await holder.query("select pg_backend_pid() as pid")).rows[0].pid;
    const consumerPid = (await consumer.query("select pg_backend_pid() as pid")).rows[0].pid;
    const defaults = (await consumer.query("select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement")).rows;
    await holder.query("begin");
    await holder.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [lockKey]);
    const store = createLimitStore(drizzle(consumer, { schema }), "test-auth-secret");
    const pending = kind === "HTTP" ? store.consume(key, { max: 100, window: 3600 }) : store.reserve("listing_read", "opaque-member");
    const settled = Promise.allSettled([pending]);
    try {
      await vi.waitFor(async () => {
        expect((await pool.query("select pg_blocking_pids($1) as blockers", [consumerPid])).rows[0].blockers).toContain(holderPid);
      }, { timeout: 5000, interval: 10 });
      expect(await settled).toMatchObject([{ status: "rejected", reason: {
        code: "limit_unavailable", cause: { cause: { code: "55P03" } },
      } }]);
      // Timeouts belong to limiter transactions, never the pool/session defaults.
      expect((await consumer.query("select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement")).rows).toEqual(defaults);
      expect((await pool.query("select count(*)::int as n from request_limit_events")).rows[0].n).toBe(0);
      if (kind === "HTTP") expect((await pool.query("select count from auth_rate_limits")).rows).toEqual([{ count: 1 }]);
    } finally {
      await holder.query("rollback");
      await settled;
      holder.release(); consumer.release();
    }
  });
});
