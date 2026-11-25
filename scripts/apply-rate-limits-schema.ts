// Owner-run RLT-30 additive step only. No env files, history replay, seeds or backfills.
// Preview: DATABASE_URL="<explicit URL>" node --import tsx scripts/apply-rate-limits-schema.ts
// Apply: DATABASE_URL="<explicit URL>" node --import tsx scripts/apply-rate-limits-schema.ts --apply
import { readFileSync } from "node:fs";
import type { RulesConnection } from "../lib/state-rules/persistence";
import { dataRightsSchemaShape } from "./apply-data-rights-schema";
import prerequisiteShape from "./data-rights-schema-shape.json";
import expectedShape from "./rate-limits-schema-shape.json";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";
import { isMain, targetClient } from "./state-pack-script";

export const migration = "0022_thankful_bloodstrike.sql";
export const schemaStatements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);
const tables = ["auth_rate_limits", "request_limit_events"];

export async function rateLimitsSchemaShape(db: RulesConnection) {
  const relations = (await db.query(`select c.relname as table_name, c.relkind as kind,
      c.relpersistence as persistence, c.relrowsecurity as row_security, c.relforcerowsecurity as force_row_security
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) order by c.relname limit 101`, [tables])).rows;
  const columns = (await db.query(`select c.relname as table_name, a.attname as column_name, format_type(a.atttypid,a.atttypmod) as type,
      a.attnotnull as required, pg_get_expr(d.adbin,d.adrelid) as default_value,
      a.attidentity as identity, a.attgenerated as generated
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname='public' and a.attnum>0 and not a.attisdropped and c.relname=any($1::text[])
    order by c.relname,a.attnum limit 101`, [tables])).rows;
  const constraints = (await db.query(`select c.relname as table_name, k.conname as name, k.contype as kind,
      pg_get_constraintdef(k.oid) as definition, k.convalidated as validated
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) and k.contype <> 'n'
    order by c.relname,k.conname limit 101`, [tables])).rows;
  const indexes = (await db.query(`select t.relname as table_name,c.relname as name,pg_get_indexdef(i.indexrelid) as definition,
      i.indisvalid as valid,i.indisready as ready from pg_index i join pg_class c on c.oid=i.indexrelid
      join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace
    where n.nspname='public' and t.relname=any($1::text[]) order by t.relname,c.relname limit 101`, [tables])).rows;
  return { relations, columns, constraints, indexes };
}

async function prerequisites(db: RulesConnection) {
  // 0021 is the preceding reviewed boundary; a partial installation is not a baseline.
  // PG17 represents NOT NULL only in attnotnull; newer PGlite also emits contype=n.
  // Column metadata checks nullability on both, so omit the redundant constraint rows.
  const comparable = (shape: Awaited<ReturnType<typeof dataRightsSchemaShape>>) => ({
    ...shape, constraints: shape.constraints.filter(row => row.kind !== "n"),
  });
  return JSON.stringify(comparable(await dataRightsSchemaShape(db))) === JSON.stringify(comparable(prerequisiteShape));
}

export async function applyRateLimitsSchema(db: RulesConnection) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    await db.query("SELECT pg_advisory_xact_lock(30,22)");
    if (!await prerequisites(db)) throw new SchemaScriptError("Apply 0021 first; unexpected prerequisites, stop for owner review");
    const shape = await rateLimitsSchemaShape(db);
    const empty = Object.values(shape).every(rows => rows.length === 0);
    const matches = JSON.stringify(shape) === JSON.stringify(expectedShape);
    if (!empty && !matches) throw new SchemaScriptError("Unexpected rate limits schema state; stop for owner review");
    if (empty) {
      for (const statement of schemaStatements()) await db.query(statement);
      if (JSON.stringify(await rateLimitsSchemaShape(db)) !== JSON.stringify(expectedShape)) {
        throw new SchemaScriptError("Installed rate limits definitions differ; stop for owner review");
      }
    }
    await db.query("COMMIT");
    return matches ? "Rate limits schema already installed; definitions match" : "Rate limits schema installed; owner may review deployment";
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}

export async function applySchemaCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.length > 1 || args.some(arg => arg !== "--apply")) throw new SchemaScriptError("Usage: apply-rate-limits-schema.ts [--apply]");
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Apply 0021, then owner-reviewed 0022 before deploying any limiter consumers. Keep both additive tables on app rollback; older code bypasses the new limits.\n${schemaStatements().join("\n")}`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt30-schema")!;
  await client.connect();
  try { console.log(await applyRateLimitsSchema(client)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
