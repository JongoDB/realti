// RLT38_SCHEMA_POSTGRES=1 runs only against the explicitly owned disposable PG17.
// Coordinate exclusivity first: this resets ONLY the five new RLT-38 tables.
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { applyRuleReviewSchema, migration, ruleReviewSchemaShape, tables } from "../../scripts/apply-rule-review-schema";
import { historicalDatabase } from "./storage-fixtures";

const connectionString = "postgresql://realti_test:local_fixture_only@127.0.0.1:55031/realti_ci_hardening";
async function connect() {
  const db = new Client({ connectionString, connectionTimeoutMillis: 3000 });
  await db.connect();
  const guard = (await db.query("SELECT current_database() AS db,current_user AS role,current_setting('server_version_num') AS version")).rows[0];
  if (guard.db !== "realti_ci_hardening" || guard.role !== "realti_test" || !guard.version.startsWith("17")) {
    await db.end(); throw new Error("Not the owned disposable PostgreSQL 17 fixture");
  }
  return db;
}
async function oldInventory(db: Client) {
  const names = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT(tablename=ANY($1::text[])) ORDER BY tablename", [tables])).rows.map(row => row.tablename as string);
  const inventory = [];
  for (const name of names) inventory.push({ name, rows: (await db.query(`SELECT count(*)::integer AS n FROM public."${name.replaceAll('"','""')}"`)).rows[0].n });
  return inventory;
}
describe.skipIf(process.env.RLT38_SCHEMA_POSTGRES !== "1")("docs/specs/state-rules.md: RLT-38 native PostgreSQL schema", () => {
  it("guards PG17, installs twice, rejects held lock and drift, preserves all older tables and matches PGlite", async () => {
    const db = await connect();
    const before = await oldInventory(db);
    const lite = await historicalDatabase(migration);
    let other: Client | undefined;
    try {
      await db.query(`DROP TABLE IF EXISTS ${tables.map(name => `public.${name}`).join(',')}`);
      for (const name of ["rule_review_immutable", "rule_review_event_erasure", "rule_review_attribution_erasure"]) await db.query(`DROP FUNCTION IF EXISTS public.${name}()`);
      expect(await applyRuleReviewSchema(db)).toMatch(/^Rule review schema installed/);
      expect(await applyRuleReviewSchema(db)).toMatch(/already installed/);
      await applyRuleReviewSchema(lite);
      expect(await ruleReviewSchemaShape(db)).toEqual(await ruleReviewSchemaShape(lite));
      other = await connect();
      await other.query("BEGIN");
      await other.query("SELECT pg_advisory_xact_lock(104,38)");
      await expect(applyRuleReviewSchema(db)).rejects.toThrow(/lock is held/);
      await other.query("ROLLBACK");
      await db.query("ALTER TABLE rule_checks ALTER COLUMN findings SET DEFAULT '[1]'::jsonb");
      await expect(applyRuleReviewSchema(db)).rejects.toThrow(/definitions/);
      await db.query("ALTER TABLE rule_checks ALTER COLUMN findings SET DEFAULT '[]'::jsonb");
      expect(await applyRuleReviewSchema(db)).toMatch(/already installed/);
      expect(await oldInventory(db)).toEqual(before);
    } finally {
      await other?.query("ROLLBACK"); await other?.end(); await lite.close(); await db.end();
    }
  });
});
