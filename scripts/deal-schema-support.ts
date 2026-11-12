import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "pg";

export interface SqlConnection {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

export const tableMigration = "0011_deal_tables.sql";
export const triggerMigration = "0012_membership_deal_access_revoke.sql";
export const tables = [
  "plans",
  "deals",
  "participants",
  "steps",
  "documents",
  "step_documents",
  "document_grants",
];
export const migrationSql = (name: string) =>
  readFileSync(new URL(`../drizzle/${name}`, import.meta.url), "utf8");

// Compare definitions, not just existence: IF NOT EXISTS can silently accept the wrong schema.
// NOT NULL is checked through attnotnull: newer PostgreSQL also records contype=n, older versions do not.
// Names/expressions are stable catalog output; OIDs, owners, statistics and data are excluded.
const tableCatalog = `select c.relname as name, jsonb_build_object(
  'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  'constraints',(select jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) order by conname) from pg_constraint where conrelid=c.oid and contype <> 'n'),
  'indexes',(select jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) order by ci.relname) from pg_index i join pg_class ci on ci.oid=i.indexrelid where i.indrelid=c.oid),
  'triggers',(select jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) order by tgname) from pg_trigger where tgrelid=c.oid and not tgisinternal),
  'policies',(select jsonb_agg(polname order by polname) from pg_policy where polrelid=c.oid)
) as definition from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[]) order by c.relname`;
const triggerCatalog = `select t.tgname as name,pg_get_triggerdef(t.oid) as definition,t.tgenabled as enabled
  from pg_trigger t where (t.tgrelid='public.memberships'::regclass and t.tgname='memberships_deal_access_revoke')
  or t.tgfoid in (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='revoke_membership_deal_access') order by name`;
const functionCatalog = `select pg_get_functiondef(p.oid) as definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='revoke_membership_deal_access' order by p.oid`;

async function catalog(db: SqlConnection) {
  return {
    tables: (await db.query(tableCatalog, [tables])).rows,
    triggers: (await db.query(triggerCatalog)).rows,
    functions: (await db.query(functionCatalog)).rows,
  };
}
let reference: ReturnType<typeof expectedCatalog> | undefined;
async function expectedCatalog() {
  // Historical DDL runs ONLY in this disposable in-memory reference, never on the target.
  const db = new PGlite();
  try {
    await db.exec("set search_path=public,pg_catalog");
    const dir = new URL("../drizzle/", import.meta.url);
    for (const name of readdirSync(dir)
      .filter(
        (name) => /^\d{4}_.*\.sql$/.test(name) && name <= triggerMigration,
      )
      .sort()) {
      await db.exec(migrationSql(name));
    }
    return await catalog(db);
  } finally {
    await db.close();
  }
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export async function inspectSchema(db: SqlConnection, requireTables: boolean) {
  reference ??= expectedCatalog();
  const expected = await reference;
  const actual = await catalog(db);
  const tablesPresent = actual.tables.length > 0;
  if (
    (requireTables || tablesPresent) &&
    !same(actual.tables, expected.tables)
  ) {
    throw new Error(
      "Unexpected deal table definitions (including partial installation); stop for owner review",
    );
  }
  const triggerPresent =
    actual.triggers.length > 0 || actual.functions.length > 0;
  if (
    triggerPresent &&
    (!same(actual.triggers, expected.triggers) ||
      !same(actual.functions, expected.functions))
  ) {
    throw new Error(
      "Unexpected membership trigger/function definition; stop for owner review",
    );
  }
  return { tablesPresent, triggerPresent };
}

export async function transaction<T>(
  db: SqlConnection,
  work: () => Promise<T>,
): Promise<T> {
  await db.query("begin");
  try {
    await db.query("set local search_path=public,pg_catalog");
    await db.query("set local lock_timeout='2s'");
    await db.query("set local statement_timeout='15s'");
    const { rows } = await db.query<{ locked: boolean }>(
      `select pg_try_advisory_xact_lock(103,34) as locked`,
    );
    if (!rows[0]?.locked)
      throw new Error(
        "Another deal rollout script holds the lock; retry later",
      );
    const result = await work();
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

export async function executeMigration(db: SqlConnection, name: string) {
  for (const statement of migrationSql(name)
    .split("--> statement-breakpoint")
    .filter((s) => s.trim()))
    await db.query(statement);
}

// No dotenv, ambient fallback URL, connection at import, or implicit apply.
export async function cli(
  moduleUrl: string,
  preview: string,
  apply: (db: SqlConnection, apply: boolean) => Promise<unknown>,
) {
  if (
    !process.argv[1] ||
    realpathSync(fileURLToPath(moduleUrl)) !== realpathSync(process.argv[1])
  )
    return;
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply") || args.length > 1)
    throw new Error("Usage: node <script.ts> [--apply]");
  let db: Client | null = null;
  if (process.env.DATABASE_URL) {
    try {
      // Constructing Client parses pg's effective target (including socket/query overrides),
      // but opens no connection. Never print the URL, password, user, or full Client object.
      db = new Client({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 5000,
        application_name: "realti-rlt103-owner-rollout",
      });
    } catch {
      throw new Error(
        "DATABASE_URL must be a valid PostgreSQL connection string",
      );
    }
  }
  console.log(
    db
      ? `Target host: ${JSON.stringify(db.host)}; database: ${JSON.stringify(db.database)}`
      : "Target host: <not set>; database: <not set> (DATABASE_URL is not set)",
  );
  if (!args.includes("--apply")) {
    console.log(
      `DRY RUN: no connection or writes. Owner review/OK required before --apply.\n${preview}`,
    );
    return;
  }
  if (!db)
    throw new Error(
      "--apply requires an explicit DATABASE_URL; no .env is loaded",
    );
  await db.connect();
  try {
    console.log(await apply(db, true));
  } finally {
    await db.end();
  }
}
