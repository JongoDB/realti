// Owner-only rollout step 4. Dry-run prints only this PR's new DDL; never replays history.
// node --conditions=react-server --import tsx scripts/apply-home-jurisdictions-schema.ts [--apply]
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { explicitDatabaseUrl, isMain } from "./jurisdiction-script";

export async function jurisdictionStatements() {
  const migration = await readFile(new URL("../drizzle/0011_home_jurisdictions.sql", import.meta.url), "utf8");
  return migration.split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);
}
export async function applyJurisdictionSchema(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.some(arg => arg !== "--apply")) throw new Error("Usage: apply-home-jurisdictions-schema.ts [--apply]");
  const statements = await jurisdictionStatements();
  if (!args.includes("--apply")) { console.log(`Dry run: ${statements.length} additive statements. Apply before deploying RLT-35. No geocoding.\n${statements.join("\n")}`); return; }
  const pool = new Pool({ connectionString: explicitDatabaseUrl(env), max: 1, connectionTimeoutMillis: 5000, statement_timeout: 30000, query_timeout: 35000 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('rlt-35-schema'))");
    // Derive PostgreSQL's canonical definitions from exactly this migration, not text
    // comparisons against a manually maintained duplicate of the constraints.
    await client.query('CREATE TEMP TABLE rlt35_expected_schema () ON COMMIT DROP');
    for (const statement of statements) await client.query(statement.replaceAll('"homes"', '"rlt35_expected_schema"'));
    for (const statement of statements) {
      const column = statement.match(/^ALTER TABLE "homes" ADD COLUMN "([a-z_]+)" text;/);
      const otherColumn = statement.match(/^ALTER TABLE "homes" ADD COLUMN "([a-z_]+)" (jsonb|double precision);/);
      const constraint = statement.match(/^ALTER TABLE "homes" ADD CONSTRAINT "([a-z_]+)" CHECK/);
      if (column || otherColumn) {
        await client.query(statement.replace('ADD COLUMN "', 'ADD COLUMN IF NOT EXISTS "'));
        const name = (column ?? otherColumn)![1];
        const { rows } = await client.query(`SELECT a.atttypid = e.atttypid AND a.atttypmod = e.atttypmod AND NOT a.attnotnull AND a.attidentity = '' AND a.attgenerated = '' AND d.oid IS NULL AS matches
          FROM pg_attribute a JOIN pg_attribute e ON e.attrelid = 'pg_temp.rlt35_expected_schema'::regclass AND e.attname = a.attname
          LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = 'public.homes'::regclass AND a.attname = $1 AND NOT a.attisdropped`, [name]);
        if (rows.length !== 1 || rows[0].matches !== true) throw new Error("Unexpected existing column definition");
      } else if (constraint) {
        const existing = await client.query("SELECT 1 FROM pg_constraint WHERE conrelid = 'public.homes'::regclass AND conname = $1", [constraint[1]]);
        if (existing.rowCount === 0) await client.query(statement);
        const { rows } = await client.query(`SELECT pg_get_constraintdef(a.oid) = pg_get_constraintdef(e.oid) AND a.convalidated AS matches
          FROM pg_constraint a JOIN pg_constraint e ON e.conrelid = 'pg_temp.rlt35_expected_schema'::regclass AND e.conname = a.conname
          WHERE a.conrelid = 'public.homes'::regclass AND a.conname = $1`, [constraint[1]]);
        if (rows.length !== 1 || rows[0].matches !== true) throw new Error("Unexpected existing constraint definition");
      } else throw new Error("Unexpected statement in jurisdiction-only migration");
    }
    await client.query("COMMIT");
    console.log("Jurisdiction schema applied. Backfill is a separate owner action after deployment.");
  } catch {
    await client.query("ROLLBACK");
    throw new Error("Schema apply failed; transaction rolled back. Inspect schema locally before retrying.");
  } finally { client.release(); await pool.end(); }
}
if (isMain(import.meta.url)) applyJurisdictionSchema(process.argv.slice(2)).catch(() => { console.error("Jurisdiction schema script failed; no credentials or database errors are logged."); process.exitCode = 1; });
