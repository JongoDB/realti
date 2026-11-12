// Owner-run additive schema step. No env files, no migration history replay.
import {randomUUID} from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "../lib/state-rules/model";
import { ingestionTransaction, type RulesConnection } from "../lib/state-rules/persistence";
import { isMain, printTarget, scriptFailed, targetClient } from "./state-pack-script";

export const migration="0016_numerous_karma.sql";
export const tables=["rule_jobs","rule_usage"];
export const schemaStatements=() => readFileSync(new URL(`../drizzle/${migration}`,import.meta.url),"utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
const tableCatalog = `SELECT c.relname AS name,jsonb_build_object(
  'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid AND contype<>'n'),
  'indexes',(SELECT jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ci.relname) FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid WHERE i.indrelid=c.oid),
  'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),
  'policies',(SELECT jsonb_agg(polname ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)
) AS definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$2 AND c.relname=ANY($1::text[]) ORDER BY c.relname`;
async function catalog(db: RulesConnection,schema="public") {
  await db.query("SET LOCAL search_path=pg_catalog");
  const rows=(await db.query(tableCatalog,[tables,schema])).rows;
  await db.query("SET LOCAL search_path=public,pg_catalog");
  return schema==="public"?rows:JSON.parse(JSON.stringify(rows).replaceAll(`${schema}.`,"public.").replaceAll(`\"${schema}\".`,`\"public\".`));
}
export async function applySourceIngestionSchema(db: RulesConnection) {
  return ingestionTransaction(db,async () => {
    const actual=await catalog(db);
    if(actual.length!==0 && actual.length!==tables.length) throw new Error("Partial ingestion schema installation; stop for owner review");
    // Build reference definitions on THIS PostgreSQL version, under the same
    // lock and timeouts. All probe DDL is rolled back before deciding to apply.
    await db.query("SAVEPOINT ingestion_reference");
    const probe=`rlt37_reference_${randomUUID().replaceAll("-","")}`;
    await db.query(`CREATE SCHEMA "${probe}"`);
    await db.query(`SET LOCAL search_path="${probe}",public,pg_catalog`);
    for(const statement of schemaStatements()) await db.query(statement.replaceAll('"public"."rule_jobs"',`"${probe}"."rule_jobs"`));
    await db.query("SET LOCAL search_path=public,pg_catalog");
    const expected=await catalog(db,probe);
    await db.query("ROLLBACK TO SAVEPOINT ingestion_reference");
    await db.query("RELEASE SAVEPOINT ingestion_reference");
    if(actual.length) {
      if(canonicalJson(actual)!==canonicalJson(expected)) throw new Error("Unexpected ingestion schema definitions; stop for owner review");
      return "Source ingestion schema already installed; definitions match";
    }
    for(const statement of schemaStatements()) await db.query(statement);
    if(canonicalJson(await catalog(db))!==canonicalJson(expected)) throw new Error("Installed ingestion definitions do not match");
    return "Source ingestion schema installed; deploy only after owner schema approval";
  });
}
export async function applySchemaCli(args: string[],env: Readonly<Record<string,string|undefined>>=process.env) {
  if(args.length>1 || args.some((arg) => arg!=="--apply")) throw new Error("Usage: apply-source-ingestion-schema.ts [--apply]");
  const client=targetClient(env.DATABASE_URL,"realti-rlt37-owner-schema"); printTarget(client);
  if(!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Owner approval required. ${schemaStatements().length} additive statements.\n${schemaStatements().join("\n")}`);
    return;
  }
  if(!client) throw new Error("--apply requires an explicit DATABASE_URL; no .env is loaded");
  await client.connect();
  try {console.log(await applySourceIngestionSchema(client));} finally {await client.end();}
}
if(isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(scriptFailed);
