// Owner-run additive RLT-38 step; no env files or migration-history replay.
// Preview: DATABASE_URL="<explicit URL>" node --import tsx scripts/apply-rule-review-schema.ts
// Apply: DATABASE_URL="<explicit URL>" node --import tsx scripts/apply-rule-review-schema.ts --apply
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "../lib/state-rules/model";
import type { RulesConnection } from "../lib/state-rules/persistence";
import { rateLimitsSchemaShape } from "./apply-rate-limits-schema";
import prerequisiteShape from "./rate-limits-schema-shape.json";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";
import { isMain, printTarget, targetClient } from "./state-pack-script";

export const migration = "0023_solid_bullseye.sql";
export const tables = ["rule_review_items", "rule_checks", "rule_status_events", "rule_status_projection", "rule_corrections"];
const functions = ["rule_review_immutable", "rule_review_event_erasure", "rule_review_attribution_erasure"];
export const schemaStatements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(statement => statement.trim()).filter(Boolean);

// Generate the expected catalog from 0023 on this server in a rolled-back schema.
// This includes the correction role/field requirement for non-erased rows.
// This includes every column/default, constraint, index, trigger, policy and the
// guard function bodies/settings. Ignoring only redundant PG18 NOT NULL rows
// preserves identical validation on PG17 and PGlite.
export async function ruleReviewSchemaShape(db: RulesConnection, schema = "public") {
  await db.query("SET LOCAL search_path=pg_catalog");
  const relations = (await db.query(`SELECT c.relname AS name,jsonb_build_object(
    'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
    'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid AND contype<>'n'),
    'indexes',(SELECT jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ci.relname) FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid WHERE i.indrelid=c.oid),
    'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),
    'policies',(SELECT jsonb_agg(pg_get_expr(polqual,polrelid)||coalesce(pg_get_expr(polwithcheck,polrelid),'' )||polname ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)
  ) AS definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname=$2 AND c.relname=ANY($1::text[]) ORDER BY c.relname`, [tables, schema])).rows;
  const guards = (await db.query(`SELECT p.proname AS name,pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=$2 AND p.proname=ANY($1::text[]) ORDER BY p.proname,p.oid`, [functions, schema])).rows;
  await db.query("SET LOCAL search_path=public,pg_catalog");
  const shape = { relations, guards };
  return schema === "public" ? shape : JSON.parse(JSON.stringify(shape).replaceAll(`${schema}.`, "public.").replaceAll(`\\\"${schema}\\\".`, '\\\"public\\\".')) as typeof shape;
}

function referenceStatement(statement: string, schema: string) {
  let result = statement;
  for (const name of [...tables, ...functions]) {
    result = result.replaceAll(`"public"."${name}"`, `"${schema}"."${name}"`).replaceAll(`public.${name}`, `${schema}.${name}`);
  }
  return result;
}

export async function applyRuleReviewSchema(db: RulesConnection) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    const lock = await db.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(104,38) AS locked");
    if (!lock.rows[0]?.locked) throw new SchemaScriptError("Rule review schema lock is held; stop for owner review");
    if (canonicalJson(await rateLimitsSchemaShape(db)) !== canonicalJson(prerequisiteShape)) throw new SchemaScriptError("Apply 0022 first; unexpected prerequisite definitions");
    // Check referenced boundaries too, before attempting any new DDL.
    for (const name of ["state_rule_versions", "rule_jobs", "user", "rule_sources"]) {
      if (!(await db.query("SELECT to_regclass($1) AS relation", [`public.${name}`])).rows[0]?.relation) throw new SchemaScriptError("Missing rule review prerequisites; apply 0014–0022 first");
    }
    const actual = await ruleReviewSchemaShape(db);
    if (actual.relations.length && actual.relations.length !== tables.length) throw new SchemaScriptError("Partial rule review schema; stop for owner review");
    const empty = !actual.relations.length && !actual.guards.length;
    await db.query("SAVEPOINT rule_review_reference");
    const probe = `rlt38_reference_${randomUUID().replaceAll("-", "")}`;
    await db.query(`CREATE SCHEMA "${probe}"`);
    await db.query(`SET LOCAL search_path="${probe}",public,pg_catalog`);
    for (const statement of schemaStatements()) {
      if (/INSERT INTO public\.rule_status_/.test(statement)) continue;
      await db.query(referenceStatement(statement, probe));
    }
    const expected = await ruleReviewSchemaShape(db, probe);
    await db.query("ROLLBACK TO SAVEPOINT rule_review_reference");
    await db.query("RELEASE SAVEPOINT rule_review_reference");
    if (!empty && canonicalJson(actual) !== canonicalJson(expected)) throw new SchemaScriptError("Unexpected rule review definitions; stop for owner review");
    if (empty) {
      for (const statement of schemaStatements()) await db.query(statement);
      if (canonicalJson(await ruleReviewSchemaShape(db)) !== canonicalJson(expected)) throw new SchemaScriptError("Installed rule review definitions differ; stop for owner review");
    }
    await db.query("COMMIT");
    return empty ? "Rule review schema installed; owner may review deployment" : "Rule review schema already installed; definitions match";
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}

export async function applySchemaCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.length > 1 || args.some(arg => arg !== "--apply")) throw new SchemaScriptError("Usage: apply-rule-review-schema.ts [--apply]");
  printTarget(targetClient(env.DATABASE_URL));
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Apply 0014–0022 first, then owner-reviewed 0023 before review consumers. Seeds imported versions as AI-drafted only. Keep all five additive tables on rollback.\n${schemaStatements().join("\n")}`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt38-schema")!;
  await client.connect();
  try { console.log(await applyRuleReviewSchema(client)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
