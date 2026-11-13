// Owner-run additive schema step. No env files, no migration history replay.
import {randomUUID} from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "../lib/state-rules/model";
import { type RulesConnection } from "../lib/state-rules/persistence";
import { isMain, printTarget, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export const migration="0018_large_ben_urich.sql";
export const tables=["plan_step_origins"];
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
async function schemaTransaction<T>(db: RulesConnection, work: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='30s'");
    await db.query("SELECT pg_advisory_xact_lock(104,45)");
    const result = await work();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
export async function applyPlanOriginsSchema(db: RulesConnection) {
  return schemaTransaction(db,async () => {
    const prerequisites = ["plans", "steps"];
    const existing = (await db.query<{ name: string }>(`SELECT c.relname AS name
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relkind IN ('r','p')`, [prerequisites])).rows;
    const missing = prerequisites.filter(name => !existing.some(row => row.name === name));
    if (missing.length) throw new SchemaScriptError(`Missing Plan origins schema prerequisites: ${missing.join(", ")}; stop for owner review`);
    const actual=await catalog(db);
    if(actual.length!==0 && actual.length!==tables.length) throw new SchemaScriptError("Partial Plan origins schema installation; stop for owner review");
    // Build reference definitions on THIS PostgreSQL version, under the same
    // lock and timeouts. All probe DDL is rolled back before deciding to apply.
    await db.query("SAVEPOINT origins_reference");
    const probe=`rlt45_reference_${randomUUID().replaceAll("-","")}`;
    await db.query(`CREATE SCHEMA "${probe}"`);
    await db.query(`SET LOCAL search_path="${probe}",public,pg_catalog`);
    for(const statement of schemaStatements()) await db.query(statement.replaceAll('"public"."plan_step_origins"',`"${probe}"."plan_step_origins"`));
    await db.query("SET LOCAL search_path=public,pg_catalog");
    const expected=await catalog(db,probe);
    await db.query("ROLLBACK TO SAVEPOINT origins_reference");
    await db.query("RELEASE SAVEPOINT origins_reference");
    if(actual.length) {
      if(canonicalJson(actual)!==canonicalJson(expected)) throw new SchemaScriptError("Unexpected Plan origins schema definitions; stop for owner review");
      return "Plan origins schema already installed; definitions match";
    }
    for(const statement of schemaStatements()) await db.query(statement);
    if(canonicalJson(await catalog(db))!==canonicalJson(expected)) throw new SchemaScriptError("Installed Plan origins definitions do not match");
    return "Plan origins schema installed; deploy only after owner schema approval";
  });
}
export async function applySchemaCli(args: string[],env: Readonly<Record<string,string|undefined>>=process.env) {
  if(args.length>1 || args.some((arg) => arg!=="--apply")) throw new SchemaScriptError("Usage: apply-plan-origins-schema.ts [--apply]");
  const client=targetClient(env.DATABASE_URL,"realti-rlt45-owner-schema"); printTarget(client);
  if(!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Owner approval required. ${schemaStatements().length} additive statements.\n${schemaStatements().join("\n")}`);
    return;
  }
  if(!client) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  await client.connect();
  try {console.log(await applyPlanOriginsSchema(client));} finally {await client.end();}
}
if(isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
