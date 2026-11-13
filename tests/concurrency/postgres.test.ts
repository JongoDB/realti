import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResult } from "pg";
import { expect, test, describe, vi } from "vitest";
import { createHardeningPool } from "./postgres";

describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 Postgres concurrency", () => {
  test("separate backend sessions wait for a row lock before reading the committed update", async () => {
    const pool = createHardeningPool();
    const schema = `proof_${randomUUID().replaceAll("-", "")}`;
    let holder: PoolClient | undefined;
    let waiter: PoolClient | undefined;
    let waiting: Promise<QueryResult> | undefined;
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
      waiting = waiter.query(`select value from ${schema}.locks where id = 1 for update`);
      await vi.waitFor(async () => {
        const blocked = await pool.query("select pg_blocking_pids($1) as blockers", [waiterPid]);
        expect(blocked.rows[0].blockers).toContain(holderPid);
      }, { timeout: 5_000, interval: 10 });

      await holder.query(`update ${schema}.locks set value = 1 where id = 1`);
      await holder.query("commit");
      expect((await waiting).rows[0].value).toBe(1);
      await waiter.query("commit");
    } finally {
      try {
        await holder?.query("rollback");
        await waiting?.catch(() => {});
        await waiter?.query("rollback");
      } finally {
        holder?.release(true);
        waiter?.release(true);
        try {
          if (created) await pool.query(`drop schema ${schema} cascade`);
        } finally {
          await pool.end();
        }
      }
    }
  });
});
