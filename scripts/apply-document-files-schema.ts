// Owner-run RLT-60a additive step: document_uploads, document_objects, document_files and
// document_storage_reservations (docs/specs/documents.md § Data, disposal and TRUST seams).
// No seeds and no backfill. Uploads stay off until DOCS_UPLOADS_ENABLED is true.
// Preview: node --import tsx scripts/apply-document-files-schema.ts
// Apply:   DATABASE_URL="<explicit URL>" node --import tsx scripts/apply-document-files-schema.ts --apply
import { readFileSync } from "node:fs";
import type { RulesConnection } from "../lib/state-rules/persistence";
import expectedShape from "./document-files-schema-shape.json";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";
import { isMain, targetClient } from "./state-pack-script";

export const migration = "0025_document_byte_protocol.sql";
export const schemaStatements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);
const tables = ["document_files", "document_objects", "document_storage_reservations", "document_uploads"];

export async function documentFilesSchemaShape(db: RulesConnection) {
  const relations = (await db.query(`select c.relname as table_name, c.relkind as kind, c.relpersistence as persistence,
      c.relrowsecurity as row_security, c.relforcerowsecurity as force_row_security
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) order by c.relname limit 101`, [tables])).rows;
  const columns = (await db.query(`select c.relname as table_name, a.attname as column_name, format_type(a.atttypid,a.atttypmod) as type,
      a.attnotnull as required, pg_get_expr(d.adbin,d.adrelid) as default_value, a.attidentity as identity, a.attgenerated as generated
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname='public' and a.attnum>0 and not a.attisdropped and c.relname=any($1::text[])
    order by c.relname,a.attnum limit 201`, [tables])).rows;
  // PG17 keeps NOT NULL in attnotnull only; newer PGlite also emits contype=n, so leave those out.
  const constraints = (await db.query(`select c.relname as table_name, k.conname as name, k.contype as kind,
      pg_get_constraintdef(k.oid) as definition, k.convalidated as validated
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) and k.contype <> 'n'
    order by c.relname,k.conname limit 201`, [tables])).rows;
  const indexes = (await db.query(`select t.relname as table_name,c.relname as name,pg_get_indexdef(i.indexrelid) as definition,
      i.indisvalid as valid,i.indisready as ready from pg_index i join pg_class c on c.oid=i.indexrelid
      join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace
    where n.nspname='public' and t.relname=any($1::text[]) order by t.relname,c.relname limit 201`, [tables])).rows;
  return { relations, columns, constraints, indexes };
}

export async function applyDocumentFilesSchema(db: RulesConnection) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    await db.query("SELECT pg_advisory_xact_lock(60,25)");
    const prerequisites = (await db.query("select to_regclass('public.documents') as documents, to_regclass('public.deals') as deals, to_regclass('public.\"user\"') as users")).rows[0];
    if (!prerequisites?.documents || !prerequisites?.deals || !prerequisites?.users) throw new SchemaScriptError("Missing prerequisites (documents, deals, user); stop for owner review");
    const shape = await documentFilesSchemaShape(db);
    const empty = Object.values(shape).every(rows => rows.length === 0);
    const matches = JSON.stringify(shape) === JSON.stringify(expectedShape);
    if (!empty && !matches) throw new SchemaScriptError("Unexpected document files schema state; stop for owner review");
    if (empty) {
      for (const statement of schemaStatements()) await db.query(statement);
      if (JSON.stringify(await documentFilesSchemaShape(db)) !== JSON.stringify(expectedShape)) {
        throw new SchemaScriptError("Installed document files definitions differ; stop for owner review");
      }
    }
    await db.query("COMMIT");
    return matches ? "Document files schema already installed; definitions match" : "Document files schema installed; uploads stay off until DOCS_UPLOADS_ENABLED";
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}

export async function applySchemaCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.length > 1 || args.some(arg => arg !== "--apply")) throw new SchemaScriptError("Usage: apply-document-files-schema.ts [--apply]");
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Apply 0025 before deploying RLT-60a. Four additive tables; no seeds or backfill. Keep them on app rollback; older code ignores them.\n${schemaStatements().join("\n")}`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt60-schema")!;
  await client.connect();
  try { console.log(await applyDocumentFilesSchema(client)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
