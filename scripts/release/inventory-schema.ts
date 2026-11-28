// docs/releases/v0.2.0.md § 2. READ-ONLY inventory of the shared schema.
// DATABASE_URL=<explicit direct URL> node --import tsx scripts/release/inventory-schema.ts
//
// One transaction, SET TRANSACTION READ ONLY, catalog queries only, then
// ROLLBACK. It reads object names from pg_catalog and never selects from an
// application table, so it prints no row data. It never prints the URL, a
// host, a database name or a driver error message.
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { isMain } from "../state-pack-script";

export type ObjectKind = "table" | "column" | "constraint" | "index" | "function" | "trigger";
export type ExpectedObject = {
  kind: ObjectKind;
  /** Table for columns, constraints and triggers; the object itself otherwise. */
  table?: string;
  name: string;
  /** True only for objects a migration drops (0020's old unique constraint). */
  dropped?: boolean;
};
export type Status = "present" | "partial" | "absent";
export type Queryable = { query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }> };

// Same order and grouping as scripts/release/dry-run-schema.ts.
export const applyScripts = [
  { script: "scripts/apply-home-jurisdictions-schema.ts", migrations: ["0011"] },
  { script: "scripts/apply-deal-schema.ts", migrations: ["0012", "0013"] },
  { script: "scripts/apply-state-pack-schema.ts", migrations: ["0014"] },
  { script: "scripts/apply-property-facts-schema.ts", migrations: ["0015"] },
  { script: "scripts/apply-source-ingestion-schema.ts", migrations: ["0016"] },
  { script: "scripts/apply-plan-events-schema.ts", migrations: ["0017"] },
  { script: "scripts/apply-plan-origins-schema.ts", migrations: ["0018"] },
  { script: "scripts/apply-notification-schema.ts", migrations: ["0019"] },
  { script: "scripts/apply-search-owner-schema.ts", migrations: ["0020"] },
  { script: "scripts/apply-data-rights-schema.ts", migrations: ["0021"] },
  { script: "scripts/apply-rate-limits-schema.ts", migrations: ["0022"] },
  { script: "scripts/apply-rule-review-schema.ts", migrations: ["0023"] },
  { script: "scripts/apply-notification-digest-schema.ts", migrations: ["0024"] },
] as const;

const drizzle = new URL("../../drizzle/", import.meta.url);
const id = String.raw`"?(?:public"?\."?)?([a-z0-9_]+)"?`;

export function migrationFiles(): string[] {
  return readdirSync(drizzle).filter((name) => /^\d{4}_.*\.sql$/.test(name) && Number(name.slice(0, 4)) >= 11).sort();
}

/** Named objects a migration creates (or drops), parsed from its committed SQL. */
export function expectedObjects(sql: string): ExpectedObject[] {
  const found: ExpectedObject[] = [];
  for (const statement of sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
    const table = statement.match(new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${id}`));
    if (table) {
      found.push({ kind: "table", name: table[1] });
      for (const [, name] of statement.matchAll(/^\s*CONSTRAINT "([a-z0-9_]+)"/gm)) found.push({ kind: "constraint", table: table[1], name });
    }
    for (const [, t, name] of statement.matchAll(new RegExp(String.raw`ALTER TABLE ${id} ADD COLUMN (?:IF NOT EXISTS )?"([a-z0-9_]+)"`, "g"))) found.push({ kind: "column", table: t, name });
    for (const [, t, name] of statement.matchAll(new RegExp(String.raw`ALTER TABLE ${id} ADD CONSTRAINT "([a-z0-9_]+)"`, "g"))) found.push({ kind: "constraint", table: t, name });
    for (const [, t, name] of statement.matchAll(new RegExp(String.raw`ALTER TABLE ${id} DROP CONSTRAINT (?:IF EXISTS )?"([a-z0-9_]+)"`, "g"))) found.push({ kind: "constraint", table: t, name, dropped: true });
    for (const [, name] of statement.matchAll(new RegExp(String.raw`CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${id} ON`, "g"))) found.push({ kind: "index", name });
    for (const [, name] of statement.matchAll(new RegExp(String.raw`CREATE (?:OR REPLACE )?FUNCTION ${id}\(`, "g"))) found.push({ kind: "function", name });
    for (const [, name, t] of statement.matchAll(new RegExp(String.raw`CREATE (?:CONSTRAINT )?TRIGGER ${id}\s[\s\S]*?\sON ${id}`, "g"))) found.push({ kind: "trigger", table: t, name });
  }
  return found;
}

export const label = (object: ExpectedObject) => `${object.dropped ? "dropped " : ""}${object.kind} ${object.table && object.kind !== "table" ? `${object.table}.` : ""}${object.name}`;
// PostgreSQL stores identifiers truncated to NAMEDATALEN - 1 = 63 bytes, so
// drizzle's longer foreign-key names exist in the catalog in shortened form.
const stored = (name: string) => Buffer.from(name).subarray(0, 63).toString();
const key = (kind: string, table: string | undefined, name: string) => `${kind}:${table ? stored(table) : ""}:${stored(name)}`;

/** Catalog-only lookups in schema public. Every column returned is an identifier. */
async function installedKeys(db: Queryable, objects: ExpectedObject[]): Promise<Set<string>> {
  const names = (kind: ObjectKind) => [...new Set(objects.filter((o) => o.kind === kind).map((o) => stored(o.name)))];
  const tables = [...new Set(objects.flatMap((o) => (o.table ? [stored(o.table)] : [])))];
  const keys = new Set<string>();
  const rows = async (text: string, params: unknown[]) => (await db.query(text, params)).rows as Record<string, string>[];
  for (const r of await rows(`SELECT c.relname, c.relkind::text AS relkind FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`, [[...names("table"), ...names("index")]])) {
    keys.add(key(["r", "p"].includes(r.relkind) ? "table" : r.relkind === "i" || r.relkind === "I" ? "index" : "other", undefined, r.relname));
  }
  for (const r of await rows(`SELECT c.relname, a.attname FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) AND a.attnum > 0 AND NOT a.attisdropped`, [tables])) keys.add(key("column", r.relname, r.attname));
  for (const r of await rows(`SELECT c.relname, k.conname FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`, [tables])) keys.add(key("constraint", r.relname, r.conname));
  for (const r of await rows(`SELECT p.proname FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`, [names("function")])) keys.add(key("function", undefined, r.proname));
  for (const r of await rows(`SELECT c.relname, t.tgname FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT t.tgisinternal AND c.relname = ANY($1::text[])`, [tables])) keys.add(key("trigger", r.relname, r.tgname));
  return keys;
}

export type MigrationReport = { migration: string; file: string; status: Status; expected: number; satisfied: number; missing: string[] };
export type ScriptReport = { script: string; migrations: readonly string[]; status: Status };

export function combine(statuses: Status[]): Status {
  if (statuses.every((s) => s === "present")) return "present";
  if (statuses.every((s) => s === "absent")) return "absent";
  return "partial";
}

/** Runs the catalog queries inside one read-only transaction and always rolls back. */
export async function inventory(db: Queryable, files = migrationFiles(), read = (file: string) => readFileSync(new URL(file, drizzle), "utf8")) {
  const perFile = files.map((file) => ({ file, migration: file.slice(0, 4), objects: expectedObjects(read(file)) }));
  await db.query("BEGIN");
  try {
    await db.query("SET TRANSACTION READ ONLY");
    await db.query("SET LOCAL statement_timeout = '15s'");
    await db.query("SET LOCAL lock_timeout = '2s'");
    const version = String(((await db.query("SELECT current_setting('server_version_num') AS v")).rows[0] as { v: string }).v);
    const installed = await installedKeys(db, perFile.flatMap((f) => f.objects));
    const migrations: MigrationReport[] = perFile.map(({ file, migration, objects }) => {
      const missing = objects.filter((o) => installed.has(key(o.kind, o.kind === "table" || o.kind === "index" || o.kind === "function" ? undefined : o.table, o.name)) === !!o.dropped);
      const satisfied = objects.length - missing.length;
      const status: Status = objects.length && satisfied === objects.length ? "present" : satisfied === 0 ? "absent" : "partial";
      return { migration, file, status, expected: objects.length, satisfied, missing: missing.map(label) };
    });
    const scripts: ScriptReport[] = applyScripts.map(({ script, migrations: ids }) => ({
      script, migrations: ids, status: combine(ids.map((m) => migrations.find((r) => r.migration === m)?.status ?? "absent")),
    }));
    return { serverMajor: Math.floor(Number(version) / 10000), migrations, scripts };
  } finally {
    await db.query("ROLLBACK");
  }
}

export function refuseTarget(databaseUrl: string | undefined): string | undefined {
  if (!databaseUrl?.trim()) return "An explicit DATABASE_URL is required; no .env files are loaded.";
  let target: URL;
  try {
    target = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(target.protocol)) throw new Error();
  } catch {
    return "DATABASE_URL must be an explicit PostgreSQL URL; no connection text is printed.";
  }
  if ([target.hostname, ...target.searchParams.getAll("host")].some((host) => host.toLowerCase().includes("-pooler"))) {
    return "Neon pooled connections (-pooler) are refused. Use the direct (unpooled) URL for the same database, branch and role.";
  }
}

/** A SQLSTATE or Node error code only; never a driver message, which can carry host names. */
export function errorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^([0-9A-Z]{5}|E[A-Z_]+)$/.test(code) ? code : "unknown";
}

export function report(result: Awaited<ReturnType<typeof inventory>>, log: (line: string) => void) {
  log(`PostgreSQL major version: ${result.serverMajor}`);
  log("Migrations:");
  for (const m of result.migrations) {
    log(`  ${m.migration} ${m.status} (${m.satisfied}/${m.expected}) ${m.file}`);
    if (m.status === "partial") for (const name of m.missing) log(`    missing: ${name}`);
  }
  log("Apply scripts:");
  for (const s of result.scripts) log(`  ${s.status.padEnd(7)} ${s.script} (${s.migrations.join(", ")})`);
  const partial = result.migrations.filter((m) => m.status === "partial").map((m) => m.migration);
  log(partial.length
    ? `STOP: partial ${partial.join(", ")}. Do not apply; report this output for a reviewed repair.`
    : "No partial migrations. Read-only transaction rolled back; nothing was written.");
  return partial.length ? 2 : 0;
}

export async function main({ args = process.argv.slice(2), env = process.env, log = console.log }: {
  args?: readonly string[]; env?: Readonly<Record<string, string | undefined>>; log?: (line: string) => void;
} = {}) {
  if (args.length) { log("Schema inventory accepts no arguments."); return 1; }
  const refusal = refuseTarget(env.DATABASE_URL);
  if (refusal) { log(refusal); return 1; }
  const client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 20000, application_name: "realti-schema-inventory" });
  try {
    await client.connect();
    return report(await inventory(client), log);
  } catch (error) {
    log(`Schema inventory failed (code ${errorCode(error)}). Nothing was written; no connection text is printed.`);
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (isMain(import.meta.url)) main().then((code) => { process.exitCode = code; });
