// Owner-run 0021 only. No env files, backfills, seeds or migration history.
import { readFileSync } from "node:fs";
import { countQuarantinedRequests } from "../lib/data-rights/operations";
import type { RulesConnection } from "../lib/state-rules/persistence";
import expectedShape from "./data-rights-schema-shape.json";
import { isMain, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export const migration = "0021_data_rights_search_erasure.sql";
export const schemaStatements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);
const tables = ["data_deletion_requests", "data_rights_cleanup_objects", "data_rights_runtime"];
export async function dataRightsSchemaShape(db: RulesConnection) {
  const columns = (await db.query(`select c.relname as table_name, a.attname as column_name, format_type(a.atttypid,a.atttypmod) as type,
      a.attnotnull as required, pg_get_expr(d.adbin,d.adrelid) as default_value
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname='public' and a.attnum>0 and not a.attisdropped
      and (c.relname=any($1::text[]) or (c.relname='searches' and a.attname='deletion_request_id'))
    order by c.relname,a.attnum limit 101`, [tables])).rows;
  const constraints = (await db.query(`select c.relname as table_name, k.conname as name, k.contype as kind,
      pg_get_constraintdef(k.oid) as definition, k.convalidated as validated
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and (c.relname=any($1::text[]) or (c.relname='searches' and
      exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='deletion_request_id' and a.attnum=any(k.conkey))))
    order by c.relname,k.conname limit 101`, [tables])).rows;
  const indexes = (await db.query(`select t.relname as table_name,c.relname as name,pg_get_indexdef(i.indexrelid) as definition,
      i.indisvalid as valid,i.indisready as ready from pg_index i join pg_class c on c.oid=i.indexrelid
      join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace
    where n.nspname='public' and t.relname=any($1::text[]) order by t.relname,c.relname limit 101`, [tables])).rows;
  return { columns, constraints, indexes };
}
async function prerequisites(db: RulesConnection) {
  const installed = await db.query<{ ready: boolean }>(`select
    to_regclass('public.searches_owner_user_id_idx') is not null and
    to_regclass('public.invitations_inviter_created_idx') is not null and
    not exists(select 1 from pg_constraint where conrelid=to_regclass('public.searches') and conname='searches_owner_user_id_unique')
    and (select pg_get_indexdef(to_regclass('public.searches_owner_user_id_idx'))) = 'CREATE INDEX searches_owner_user_id_idx ON public.searches USING btree (owner_user_id)'
    and (select pg_get_indexdef(to_regclass('public.invitations_inviter_created_idx'))) = 'CREATE INDEX invitations_inviter_created_idx ON public.invitations USING btree (invited_by_user_id, created_at)'
    as ready`);
  return installed.rows[0]?.ready === true;
}
export async function applyDataRightsSchema(db: RulesConnection) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    await db.query("SELECT pg_advisory_xact_lock(140,21)");
    if (!await prerequisites(db)) throw new SchemaScriptError("Apply 0020 first; unexpected prerequisites, stop for owner review");
    const shape = await dataRightsSchemaShape(db);
    const empty = !shape.columns.length && !shape.constraints.length && !shape.indexes.length;
    const matches = JSON.stringify(shape) === JSON.stringify(expectedShape);
    if (!empty && !matches) throw new SchemaScriptError("Unexpected data rights schema state; stop for owner review");
    if (empty) {
      // An empty table or conflicting view must not masquerade as absent.
      const existing = await db.query(`select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relname=any($1::text[]) limit 1`, [tables]);
      if (existing.rows.length) throw new SchemaScriptError("Unexpected data rights objects; stop for owner review");
      for (const statement of schemaStatements()) await db.query(statement);
      if (JSON.stringify(await dataRightsSchemaShape(db)) !== JSON.stringify(expectedShape)) throw new SchemaScriptError("Installed data rights definitions differ; stop for owner review");
    }
    await db.query("COMMIT");
    return matches ? "Data rights schema already installed; definitions match" : "Data rights schema installed; owner may review deployment";
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}
export async function applySchemaCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.length > 1 || args.some(arg => arg !== "--apply")) throw new SchemaScriptError("Usage: apply-data-rights-schema.ts [--apply]");
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Apply 0020, then owner-reviewed 0021 before deployment and enablement.\n${schemaStatements().join("\n")}`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt140-schema")!;
  await client.connect();
  try { console.log(`${await applyDataRightsSchema(client)}; quarantined: ${await countQuarantinedRequests(client)}`); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
