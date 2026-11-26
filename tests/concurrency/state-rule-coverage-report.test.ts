import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { readCoverageSnapshot } from "../../scripts/state-rules/coverage-repository";
import { createCoverageReport } from "../../scripts/state-rules/coverage-report";
import { createHardeningPool, hardeningDatabaseUrl } from "./postgres";

// AUTHOR ONLY until the lead allocates a fresh local fixture. No connection at import.
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("coverage_snapshot_gate_timeout")), 5000);
    })]);
  } finally { clearTimeout(timer); }
}
const connection = (client: PoolClient): RulesConnection => ({ async query<T>(statement: string, params?: unknown[]) {
  const result = await client.query(statement, params);
  return { rows: result.rows as T[] };
} });

describe("RLT-42 / state-pa.md: real PG17 coverage-report MVCC snapshot", () => {
  let pool: Pool;
  const clients = new Set<PoolClient>(), users: string[] = [], searches: string[] = [];

  beforeAll(async () => {
    hardeningDatabaseUrl();
    pool = createHardeningPool();
    const guard = (await pool.query(`SELECT current_database() AS database,current_setting('server_version_num')::int AS version`)).rows[0];
    expect(guard.database).toBe("realti_ci_hardening");
    expect(guard.version).toBeGreaterThanOrEqual(170000);
    expect(guard.version).toBeLessThan(180000);
    const existing = (await pool.query(`SELECT to_regclass('public.homes') AS homes,
      (SELECT count(*)::int FROM pg_catalog.pg_tables WHERE schemaname='public') AS public_tables`)).rows[0];
    if (existing.homes === null) {
      if (existing.public_tables !== 0) throw new Error("coverage_fixture_requires_empty_or_complete_schema");
      // Canonical bootstrap is allowed only on an empty, explicitly guarded
      // disposable database. Never replay an installed schema without a journal.
      await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    }
    expect((await pool.query(`SELECT to_regclass('public.plans') AS plans,to_regclass('public.deals') AS deals,
      to_regclass('public.rule_status_projection') AS rule_status,to_regclass('public.notification_digest_items') AS digest_items,
      EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='searches' AND column_name='deletion_request_id') AS deletion_fence`)).rows[0])
      .toEqual({ plans: "plans", deals: "deals", rule_status: "rule_status_projection", digest_items: "notification_digest_items", deletion_fence: true });
  });

  afterEach(async () => {
    for (const client of clients) {
      try { await client.query("ROLLBACK"); } finally { client.release(); }
    }
    clients.clear();
    for (const id of searches.splice(0)) await pool.query("DELETE FROM searches WHERE id=$1", [id]);
    for (const id of users.splice(0)) await pool.query('DELETE FROM "user" WHERE id=$1', [id]);
  });
  afterAll(async () => { await pool?.end(); if (pool) expect(pool.totalCount).toBe(0); });

  async function acquire() { const client = await pool.connect(); clients.add(client); return client; }
  async function addHome(client: PoolClient, id: string, searchId: string, userId: string, now: Date) {
    const address = { addressLine: "991 PRIVATE-COVERAGE-STREET", city: "PRIVATE-POSTAL-CITY", state: "PA", zip: "15201" };
    const lookup = { ...newLookup(now.getTime()), status: "resolved", placeStatus: "present", resolvedAt: now.toISOString() };
    await client.query(`INSERT INTO homes(id,search_id,source,source_url,canonical_url,address_line,city,state,zip,status,saved_by_user_id,
      jurisdiction_state,state_fips,county_fips,county_name,county_subdivision_geoid,county_subdivision_name,
      place_geoid,place_name,place_kind,unified_school_district_geoid,unified_school_district_name,census_tract_geoid,census_tract_name,
      jurisdiction_address_key,jurisdiction_lookup)
      VALUES($1,$2,'other',$3,$3,$4,$5,$6,$7,'sold',$8,'PA','42','42003','Allegheny County','4200361000','Pittsburgh',
      '4261000','Pittsburgh','incorporated','4219170','Pittsburgh School District','42003020100','201.00',$9,$10::jsonb)`,
    [id, searchId, `https://example.invalid/private-coverage/${id}`, address.addressLine, address.city, address.state, address.zip, userId, addressKey(address), JSON.stringify(lookup)]);
  }

  it("a concurrently committed home and active Deal appear only in the next whole report snapshot", async () => {
    const setup = await acquire(), reader = await acquire(), writer = await acquire();
    const now = (await reader.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
    const userId = randomUUID(), searchId = randomUUID(), oldHome = randomUUID(), newHome = randomUUID(), newDeal = randomUUID();
    users.push(userId); searches.push(searchId);
    await setup.query('INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES($1,$2,true,$3,$3)', [userId, `${userId}@example.invalid`, now]);
    await setup.query("INSERT INTO searches(id,owner_user_id,name) VALUES($1,$2,'PRIVATE-COVERAGE-SEARCH')", [searchId, userId]);
    await addHome(setup, oldHome, searchId, userId, now);

    const homesRead = gate(), resume = gate(), statements: string[] = [];
    const gated: RulesConnection = { async query<T>(statement: string, params?: unknown[]) {
      statements.push(statement);
      const result = await reader.query(statement, params);
      if (/FROM homes/.test(statement)) {
        const settings = (await reader.query(`SELECT current_setting('transaction_isolation') AS isolation,
          current_setting('transaction_read_only') AS read_only,current_setting('lock_timeout') AS lock_timeout,
          current_setting('statement_timeout') AS statement_timeout`)).rows[0];
        expect(settings).toEqual({ isolation: "repeatable read", read_only: "on", lock_timeout: "2s", statement_timeout: "30s" });
        homesRead.resolve();
        await bounded(resume.promise);
      }
      return { rows: result.rows as T[] };
    } };
    const pending = readCoverageSnapshot(gated, now);
    // Reject early query failures rather than hiding them behind the gate timeout.
    const firstRead = Promise.race([homesRead.promise, pending.then(() => { throw new Error("coverage_snapshot_did_not_pause"); })]);
    try {
      await bounded(firstRead);
      await writer.query("BEGIN");
      await addHome(writer, newHome, searchId, userId, now);
      const plan = (await writer.query<{ id: string }>("INSERT INTO plans(search_id) VALUES($1) RETURNING id", [searchId])).rows[0].id;
      await writer.query(`INSERT INTO deals(id,plan_id,home_id,home_snapshot,status,effective_on)
        VALUES($1,$2,$3,$4::jsonb,'under_contract',$5::date)`, [newDeal, plan, newHome,
        JSON.stringify({ addressLine: "999 PRIVATE-DEAL-SNAPSHOT", city: null, state: "PA", zip: null }), now.toISOString().slice(0, 10)]);
      await writer.query("COMMIT");
      expect((await setup.query("SELECT id FROM deals WHERE id=$1", [newDeal])).rows).toHaveLength(1);
      resume.resolve();
      const snapshot = await bounded(pending);
      expect(snapshot.homes.filter(row => row.searchId === searchId).map(row => row.id)).toEqual([oldHome]);
      expect(snapshot.deals.filter(row => row.searchId === searchId)).toEqual([]);
      expect(statements[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      expect(statements.at(-1)).toBe("COMMIT");
      expect(statements.filter(statement => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|pg_advisory)\b/i.test(statement))).toEqual([]);

      const next = await readCoverageSnapshot(connection(reader), now);
      expect(next.homes.filter(row => row.searchId === searchId).map(row => row.id).sort()).toEqual([oldHome, newHome].sort());
      expect(next.deals.filter(row => row.searchId === searchId)).toEqual([{ id: newDeal, searchId, homeId: newHome, status: "under_contract" }]);
      const report = await createCoverageReport({ readSnapshot: async () => next }, { clock: () => now });
      expect(report.tuples.some(tuple => tuple.countySubdivisionGeoid === "4200361000" && tuple.schoolDistrictGeoid === "4219170")).toBe(true);
      const output = JSON.stringify(report);
      for (const secret of [userId, searchId, oldHome, newHome, newDeal, "PRIVATE-COVERAGE-STREET", "PRIVATE-POSTAL-CITY", "PRIVATE-COVERAGE-SEARCH", "PRIVATE-DEAL-SNAPSHOT", "@example.invalid"])
        expect(output).not.toContain(secret);
    } finally {
      resume.resolve();
      await pending.catch(() => undefined);
    }
  });
});
