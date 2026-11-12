// Owner-only additive rollout for docs/specs/property-facts.md. Never replay history
// on the target or run db:migrate. node scripts/apply-property-facts-schema.ts [--apply]
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "pg";

interface SqlConnection {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

// Temporary sequence number until the preceding schema PRs are integrated.
const migration = "0012_property_facts.sql";
const tables = ["property_fact_area_data", "property_fact_sources"];

export async function propertyFactsStatements(): Promise<string[]> {
  const statements = readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
    .split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);
  if (statements.length === 0 || statements.some(statement =>
    !/^(CREATE TABLE "property_fact_(sources|area_data)" \(|ALTER TABLE "property_fact_sources" ADD CONSTRAINT "property_fact_sources_home_id_homes_id_fk" FOREIGN KEY)/.test(statement))) {
    throw new Error("Unexpected statement in property facts migration; stop for owner review");
  }
  return statements;
}

// Use canonical catalog definitions, not existence alone. NOT NULL is compared
// through attnotnull; PG versions differ in whether they also expose contype=n.
const tableCatalog = `SELECT c.relname AS name, jsonb_build_object(
  'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid AND contype <> 'n'),
  'indexes',(SELECT jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ci.relname) FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid WHERE i.indrelid=c.oid),
  'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),
  'policies',(SELECT jsonb_agg(polname ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)
) AS definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`;

let reference: Promise<unknown[]> | undefined;
async function expectedCatalog(statements: readonly string[]) {
  const db = new PGlite();
  try {
    await db.exec("SET search_path = public, pg_catalog");
    // Only the FK's referenced key is needed in this disposable reference. No
    // historical migration is needed here, and none ever executes on the target.
    await db.exec("CREATE TABLE homes (id uuid PRIMARY KEY)");
    for (const statement of statements) await db.exec(statement);
    return (await db.query(tableCatalog, [tables])).rows;
  } finally { await db.close(); }
}

export async function applyPropertyFactsStatements(db: SqlConnection, apply = false) {
  if (!apply) return { dryRun: true };
  const statements = await propertyFactsStatements();
  reference ??= expectedCatalog(statements);
  const expected = await reference;
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path = public, pg_catalog");
    await db.query("SET LOCAL lock_timeout = '2s'");
    await db.query("SET LOCAL statement_timeout = '15s'");
    const { rows } = await db.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(54, 1) AS locked");
    if (!rows[0]?.locked) throw new Error("Another property facts rollout holds the lock; retry later");
    const actual = (await db.query(tableCatalog, [tables])).rows;
    const tablesPresent = actual.length > 0;
    const same = (rows: unknown[]) => JSON.stringify(rows) === JSON.stringify(expected);
    if (tablesPresent && !same(actual)) {
      throw new Error("Unexpected property facts table definitions (including partial installation); stop for owner review");
    }
    if (!tablesPresent) for (const statement of statements) await db.query(statement);
    if (!same((await db.query(tableCatalog, [tables])).rows)) {
      throw new Error("Unexpected property facts table definitions after apply; stop for owner review");
    }
    await db.query("COMMIT");
    return { tablesApplied: !tablesPresent };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function applyPropertyFactsSchema(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.some(arg => arg !== "--apply") || args.length > 1) throw new Error("Usage: node scripts/apply-property-facts-schema.ts [--apply]");
  let db: Client | undefined;
  if (env.DATABASE_URL) {
    try {
      const url = new URL(env.DATABASE_URL);
      if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new Error();
      // Parses pg's effective target, including socket/query overrides, without
      // connecting. Never print the URL, user, password, or Client object.
      db = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 15000, query_timeout: 20000, application_name: "realti-rlt54-owner-rollout" });
    } catch { throw new Error("DATABASE_URL must be a valid PostgreSQL URL"); }
  }
  console.log(db
    ? `Target host: ${JSON.stringify(db.host)}; database: ${JSON.stringify(db.database)}`
    : "Target host: <not set>; database: <not set> (DATABASE_URL is not set)");
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Owner review/OK required before --apply.\n${(await propertyFactsStatements()).join("\n")}`);
    return;
  }
  if (!db) throw new Error("--apply requires an explicit DATABASE_URL; no .env is loaded");
  try {
    await db.connect();
    console.log(await applyPropertyFactsStatements(db, true));
  } finally { await db.end(); }
}

// realpath also recognizes a symlinked entry point. Importing this module never
// opens a connection, loads environment files, or executes the CLI.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  applyPropertyFactsSchema(process.argv.slice(2)).catch(() => {
    console.error("Property facts schema script failed; no credentials or database errors are logged. Review arguments/schema before retrying.");
    process.exitCode = 1;
  });
}
