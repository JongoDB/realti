import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResult } from "pg";
import { expect, test, describe, vi } from "vitest";
import { createHardeningPool } from "./postgres";

describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 Postgres concurrency", () => {
  test("separate backend sessions wait for a row lock before reading the committed update", async () => {
    const pool = createHardeningPool();
    const poolErrors: Error[] = [];
    pool.on("error", (error) => { poolErrors.push(error); });
    const schema = `proof_${randomUUID().replaceAll("-", "")}`;
    let holder: PoolClient | undefined;
    let waiter: PoolClient | undefined;
    let waiting: Promise<QueryResult | { error: unknown }> | undefined;
    let created = false;
    try {
      holder = await pool.connect();
      waiter = await pool.connect();
      const holderPid = (await holder.query("select pg_backend_pid() as pid")).rows[0].pid;
      const waiterPid = (await waiter.query("select pg_backend_pid() as pid")).rows[0].pid;
      expect(holderPid).not.toBe(waiterPid);
      await pool.query(`create schema ${schema}`);
      created = true;
      await pool.query(`create table ${schema}.locks (id integer primary key, value integer not null)`);
      await pool.query(`insert into ${schema}.locks values (1, 0)`);
      await holder.query("begin");
      await holder.query(`select * from ${schema}.locks where id = 1 for update`);
      await waiter.query("begin");
      waiting = waiter.query(`select value from ${schema}.locks where id = 1 for update`).catch((error: unknown) => ({ error }));
      await vi.waitFor(async () => {
        const blocked = await pool.query("select pg_blocking_pids($1) as blockers", [waiterPid]);
        expect(blocked.rows[0].blockers).toContain(holderPid);
      }, { timeout: 5_000, interval: 10 });

      await holder.query(`update ${schema}.locks set value = 1 where id = 1`);
      await holder.query("commit");
      const observed = await waiting;
      if ("error" in observed) throw observed.error;
      expect(observed.rows[0].value).toBe(1);
      await waiter.query("commit");
      expect(poolErrors).toEqual([]);
    } finally {
      // Cleanup must never replace the test's original assertion/connection failure.
      await holder?.query("rollback").catch(() => {});
      try { holder?.release(true); } catch {}
      await waiting;
      await waiter?.query("rollback").catch(() => {});
      try { waiter?.release(true); } catch {}
      if (created) await pool.query(`drop schema ${schema} cascade`).catch(() => {});
      await pool.end().catch(() => {});
    }
  });
});
