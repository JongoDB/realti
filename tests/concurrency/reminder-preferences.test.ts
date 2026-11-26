import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { accessEpochKey, notificationAccess, savePreferences } from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { createHardeningPool, hardeningDatabaseUrl } from "./postgres";

// The lead owns service/schema setup. This file performs no DDL or migration.
describe("docs/specs/notifications.md: real PG17 reminder-only consent races", () => {
  let pool: Pool;
  const ownedSearches: string[] = [], ownedUsers: string[] = [];
  beforeAll(async () => {
    const target = new URL(hardeningDatabaseUrl());
    if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) || target.port !== "55036" || target.username !== "realti_test") {
      throw new Error("reminder preference races require allocated loopback PG17 lane 55036 / realti_test");
    }
    pool = createHardeningPool();
    const { rows } = await pool.query("select current_database() as db,current_user as role,current_setting('server_version_num')::int as version,to_regclass('public.notification_preferences') as preferences");
    expect(rows[0]).toMatchObject({ db: "realti_ci_hardening", role: "realti_test", preferences: "notification_preferences" });
    expect(rows[0].version).toBeGreaterThanOrEqual(170000); expect(rows[0].version).toBeLessThan(180000);
    setTestDb(drizzle(pool, { schema }));
  });
  afterEach(async () => {
    for (const id of ownedSearches.splice(0)) await pool.query("delete from searches where id=$1", [id]);
    for (const id of ownedUsers.splice(0)) await pool.query('delete from "user" where id=$1', [id]);
  });
  afterAll(async () => { setTestDb(null); await pool?.end(); });

  async function fixture() {
    const db = getDb(); const now = new Date();
    const buyer = crypto.randomUUID(), actor = crypto.randomUUID(), email = `${actor}@example.com`;
    ownedUsers.push(actor, buyer);
    await db.insert(schema.user).values([
      { id: buyer, email: `${buyer}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
      { id: actor, email, emailVerified: true, createdAt: now, updatedAt: now },
    ]);
    const search = await createSearch(buyer, "Consent race fixture");
    if (!search.ok) throw new Error("fixture search"); ownedSearches.push(search.searchId);
    const [member] = await db.insert(schema.memberships).values({ searchId: search.searchId, userId: actor, role: "partner" }).returning();
    const seed = await savePreferences(actor, search.searchId, { reminders: false, copies: false, digest: true });
    if (!seed.ok) throw new Error("fixture consent");
    return { db, buyer, actor, email, searchId: search.searchId, member, old: seed.preference };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function changeEpoch(f: Fixture, kind: "membership" | "invite") {
    const connection = await pool.connect();
    try {
      await connection.query("begin");
      if (kind === "membership") {
        await connection.query("delete from memberships where id=$1", [f.member.id]);
        await connection.query("insert into memberships(search_id,user_id,role) values($1,$2,'partner')", [f.searchId, f.actor]);
      } else {
        await connection.query("insert into invitations(search_id,email,role,token_hash,invited_by_user_id,expires_at,accepted_at) values($1,$2,'partner',$3,$4,clock_timestamp()+interval '1 day',clock_timestamp())",
          [f.searchId, f.email, crypto.randomUUID(), f.buyer]);
      }
      await connection.query("commit");
    } catch (error) { await connection.query("rollback"); throw error; }
    finally { connection.release(); }
  }
  async function holdUser(actor: string) {
    const holder = await pool.connect();
    try {
      await holder.query("begin");
      await holder.query("select user_id from notification_users where user_id=$1 for update", [actor]);
      const pid = (await holder.query("select pg_backend_pid() as pid")).rows[0].pid as number;
      return { holder, pid };
    } catch (error) { holder.release(); throw error; }
  }
  async function blockedBy(holderPid: number) {
    await vi.waitFor(async () => {
      const { rows } = await pool.query("select pid,query from pg_stat_activity where datname=current_database() and $1=any(pg_blocking_pids(pid))", [holderPid]);
      expect(rows).toHaveLength(1);
      expect(rows[0].pid).not.toBe(holderPid);
      expect(rows[0].query).toContain("notification_users");
    }, { timeout: 5000, interval: 10 });
  }
  async function current(f: Fixture) {
    const [preference] = await f.db.select().from(schema.notificationPreferences).where(and(eq(schema.notificationPreferences.searchId, f.searchId), eq(schema.notificationPreferences.userId, f.actor)));
    const access = await f.db.transaction(tx => notificationAccess(tx, f.actor, f.searchId));
    return { preference, access };
  }
  const save = (f: Fixture) => savePreferences(f.actor, f.searchId, { reminders: true, copies: false }, { preserveEffectiveDigest: true });

  it.each(["membership", "invite"] as const)("rechecks the %s epoch changed while the real save waits on the notification user lock", async kind => {
    const f = await fixture(), lock = await holdUser(f.actor);
    const saving = save(f); let released = false;
    try {
      await blockedBy(lock.pid);
      await changeEpoch(f, kind);
      await lock.holder.query("commit"); lock.holder.release(); released = true;
      expect(await saving).toMatchObject({ ok: true });
      const { preference, access } = await current(f);
      expect(access).not.toBeNull();
      expect(accessEpochKey(preference.accessEpoch)).toBe(accessEpochKey(access!.epoch));
      expect(accessEpochKey(preference.accessEpoch)).not.toBe(accessEpochKey(f.old.accessEpoch));
      expect(preference).toMatchObject({ reminders: true, digest: false, digestEnabledAt: null, digestCopyVersion: null });
    } finally {
      if (!released) { await lock.holder.query("rollback"); lock.holder.release(); }
      await Promise.allSettled([saving]);
    }
  });
  it.each(["membership", "invite"] as const)("a save before the %s epoch change retains old evidence only in its old epoch", async kind => {
    const f = await fixture(), lock = await holdUser(f.actor);
    const saving = save(f); let released = false;
    try {
      await blockedBy(lock.pid);
      await lock.holder.query("commit"); lock.holder.release(); released = true;
      const result = await saving;
      expect(result).toMatchObject({ ok: true, preference: { digest: true, digestEnabledAt: f.old.digestEnabledAt, digestCopyVersion: f.old.digestCopyVersion } });
      await changeEpoch(f, kind);
      const stale = await current(f);
      expect(accessEpochKey(stale.preference.accessEpoch)).not.toBe(accessEpochKey(stale.access!.epoch));
      expect(await save(f)).toMatchObject({ ok: true, preference: { digest: false, digestEnabledAt: null, digestCopyVersion: null } });
    } finally {
      if (!released) { await lock.holder.query("rollback"); lock.holder.release(); }
      await Promise.allSettled([saving]);
    }
  });
  it("denies an actor removed while blocked without updating their former preference", async () => {
    const f = await fixture(), lock = await holdUser(f.actor);
    const saving = save(f); let released = false;
    try {
      await blockedBy(lock.pid);
      const mutation: PoolClient = await pool.connect();
      try { await mutation.query("update memberships set removed_at=clock_timestamp() where id=$1", [f.member.id]); }
      finally { mutation.release(); }
      await lock.holder.query("commit"); lock.holder.release(); released = true;
      expect(await saving).toMatchObject({ ok: false, code: "not_found" });
      const { preference, access } = await current(f);
      expect(access).toBeNull(); expect(preference).toEqual(f.old);
    } finally {
      if (!released) { await lock.holder.query("rollback"); lock.holder.release(); }
      await Promise.allSettled([saving]);
    }
  });
});
