import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, getDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { scheduleSearchDeletion, undoSearchDeletion } from "../../lib/data-rights/deletion";
import { lockSearchFence } from "../../lib/data-rights/guards";
import { createSearch } from "../../lib/searches/create-search";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

let pool: Pool;
let observer: PoolClient;
let blocker: PoolClient;
const applicationName = "rlt140-deletion-race";
const actor = (userId: string) => ({ userId, sessionCreatedAt: new Date() });

async function waitingFor(query: string) {
  await vi.waitFor(async () => {
    const result = await observer.query(`select pid from pg_stat_activity
      where application_name=$1 and wait_event_type='Lock' and query ~* $2`, [applicationName, query]);
    expect(result.rows.length).toBeGreaterThan(0);
  }, { timeout: 5000, interval: 10 });
}

describe("docs/specs/data-rights.md — search deletion races on disposable PostgreSQL", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = applicationName;
    observer = await pool.connect();
    blocker = await pool.connect();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  }, 60000);
  beforeEach(async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    await observer.query("truncate data_rights_cleanup_objects, data_deletion_requests, data_rights_runtime, searches cascade");
    await observer.query('delete from "user"');
  });
  afterAll(async () => {
    setTestDb(null); vi.unstubAllEnvs();
    await blocker?.query("rollback").catch(() => {});
    blocker?.release(); observer?.release();
    await pool?.end();
  });

  it("an admitted operation commits before scheduling obtains the search fence", async () => {
    const f = await commandFixture();
    let admitted!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { admitted = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    const admission = getDb().transaction(async tx => {
      expect(await lockSearchFence(tx, f.people.partner, f.search.id)).toBe(true);
      admitted();
      await finish;
      await tx.update(schema.homes).set({ addressLine: "Admitted before suspension" }).where(eq(schema.homes.id, f.home.id));
    });
    await ready;
    const scheduling = scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    try { await waitingFor('searches.*for update'); }
    finally { release(); await Promise.allSettled([admission, scheduling]); }
    expect((await scheduling).ok).toBe(true);
    expect((await observer.query("select address_line from homes where id=$1", [f.home.id])).rows[0].address_line).toBe("Admitted before suspension");
    expect((await observer.query("select deletion_request_id from searches where id=$1", [f.search.id])).rows[0].deletion_request_id).not.toBeNull();
  });

  it("scheduling wins admission: a waiting operation observes the fence and publishes nothing", async () => {
    const f = await commandFixture();
    await blocker.query("begin");
    await blocker.query("select id from memberships where search_id=$1 and user_id=$2 for update", [f.search.id, f.people.buyer]);
    const scheduling = scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    const admissions: Promise<boolean>[] = [];
    try {
      await waitingFor('memberships.*for update');
      admissions.push(getDb().transaction(async tx => {
        const allowed = await lockSearchFence(tx, f.people.partner, f.search.id);
        if (allowed) await tx.update(schema.homes).set({ addressLine: "Must not publish" }).where(eq(schema.homes.id, f.home.id));
        return allowed;
      }));
      await waitingFor('searches.*for share');
    } finally {
      await blocker.query("rollback");
      await Promise.allSettled([scheduling, ...admissions]);
    }
    expect((await scheduling).ok).toBe(true);
    expect(await admissions[0]).toBe(false);
    expect((await observer.query("select address_line from homes where id=$1", [f.home.id])).rows[0].address_line).toBe("1 Main St");
  });

  it("scheduling against createSearch at the cap counts the fenced root and leaves undo unconditional", async () => {
    const f = await commandFixture();
    for (let n = 1; n < 5; n++) expect((await createSearch(f.people.buyer, `Search ${n}`)).ok).toBe(true);
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || $1,0))", [f.people.buyer]);
    const creation = createSearch(f.people.buyer, "Sixth search");
    try {
      await waitingFor('pg_advisory_xact_lock');
      expect((await scheduleSearchDeletion(actor(f.people.buyer), f.search.id, "Home", crypto.randomUUID())).ok).toBe(true);
    } finally { await blocker.query("rollback"); await Promise.allSettled([creation]); }
    expect(await creation).toEqual({ ok: false, code: "search_cap" });
    expect(await undoSearchDeletion(actor(f.people.buyer), f.search.id)).toEqual({ ok: true });
    expect((await observer.query("select count(*)::int as n from searches where owner_user_id=$1", [f.people.buyer])).rows[0].n).toBe(5);
  });
});
