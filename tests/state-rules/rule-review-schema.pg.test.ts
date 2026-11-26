// RLT38_SCHEMA_POSTGRES=1 runs only against the explicitly owned disposable PG17.
// Coordinate exclusivity first: this resets ONLY the five new RLT-38 tables.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { applyRuleReviewSchema, migration, ruleReviewSchemaShape, tables } from "../../scripts/apply-rule-review-schema";
import { historicalDatabase } from "./storage-fixtures";

function schemaTarget() {
  const explicit = process.env.RLT38_SCHEMA_DATABASE_URL;
  if (!explicit) throw new Error("RLT38_SCHEMA_DATABASE_URL must name the fresh owned schema lane");
  const target = new URL(explicit);
  if (target.protocol !== "postgresql:" || target.hostname !== "127.0.0.1" || target.port !== "55033" || target.pathname !== "/realti_ci_hardening" || target.username !== "realti_test" || target.search || target.hash) {
    throw new Error("Not the fresh owned RLT-38 schema lane on 127.0.0.1:55033");
  }
  return explicit;
}
async function connect() {
  const db = new Client({ connectionString: schemaTarget(), connectionTimeoutMillis: 3000 });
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
      // Real PostgreSQL CHECK semantics: NULL must not silently pass on a
      // non-erased row. All fixture linkage rolls back, including immutable rows.
      await db.query("BEGIN");
      try {
        const ruleId = `fixture.${randomUUID()}`;
        await db.query("INSERT INTO state_rules(rule_id,effective_at) VALUES ($1,'\"as_of\"')", [ruleId]);
        await db.query("INSERT INTO state_rule_versions(rule_id,version,envelope,content_hash,origin) VALUES ($1,1,'{}',repeat('b',64),'human')", [ruleId]);
        for (const attribution of ["recorded", "not_recorded"]) {
          for (const [role, field] of [[null, "statement"], ["agent", null], [null, null]]) {
            await db.query("SAVEPOINT correction_required_fields");
            await expect(db.query("INSERT INTO rule_corrections(rule_id,version,submitter_attribution,submitter_role,category,field) VALUES ($1,1,$2,$3,'wording',$4)", [ruleId, attribution, role, field])).rejects.toThrow(/rule_corrections_valid/);
            await db.query("ROLLBACK TO SAVEPOINT correction_required_fields");
            await db.query("RELEASE SAVEPOINT correction_required_fields");
          }
        }
        await db.query("INSERT INTO rule_corrections(rule_id,version,submitter_attribution,submitter_role,category,field) VALUES ($1,1,'erased',NULL,'wording',NULL),($1,1,'not_recorded','agent','wording','statement')", [ruleId]);
        expect((await db.query("SELECT submitter_attribution,submitter_role,field FROM rule_corrections WHERE rule_id=$1 ORDER BY submitter_attribution", [ruleId])).rows).toEqual([
          { submitter_attribution: "erased", submitter_role: null, field: null },
          { submitter_attribution: "not_recorded", submitter_role: "agent", field: "statement" },
        ]);
      } finally { await db.query("ROLLBACK"); }
      const constraint = (await db.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='public.rule_corrections'::regclass AND conname='rule_corrections_valid'")).rows[0].definition;
      try {
        await db.query("ALTER TABLE rule_corrections DROP CONSTRAINT rule_corrections_valid");
        await db.query("ALTER TABLE rule_corrections ADD CONSTRAINT rule_corrections_valid CHECK (revision>0)");
        await expect(applyRuleReviewSchema(db)).rejects.toThrow(/definitions/);
      } finally {
        await db.query("ALTER TABLE rule_corrections DROP CONSTRAINT IF EXISTS rule_corrections_valid");
        await db.query(`ALTER TABLE rule_corrections ADD CONSTRAINT rule_corrections_valid ${constraint}`);
      }
      expect(await applyRuleReviewSchema(db)).toMatch(/already installed/);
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
