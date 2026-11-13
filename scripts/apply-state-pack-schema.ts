// Reviewed one-off: only this PR's new statements reach the target.
// npx tsx scripts/apply-state-pack-schema.ts [--apply]
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  rulesTransaction,
  type RulesConnection,
} from "../lib/state-rules/persistence";
import { canonicalJson } from "../lib/state-rules/model";
import {
  isMain,
  printTarget,
  scriptFailed,
  targetClient,
} from "./state-pack-script";

export const migration = "0014_state_pack_tables.sql";
export const tables = [
  "state_pack_releases",
  "state_rules",
  "state_rule_versions",
  "rule_sources",
  "rule_source_snapshots",
  "rule_source_observations",
  "rule_version_sources",
  "rule_version_calendars",
  "rule_coverage",
  "state_readiness",
];
export const schemaStatements = () =>
  readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);

// Same definition-based replay check used by RLT-103. Ignore OIDs/owners/data,
// compare columns, defaults, checks/FKs, indexes, triggers and policies.
const tableCatalog = `SELECT c.relname AS name,jsonb_build_object(
  'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
  'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname) FROM pg_constraint WHERE conrelid=c.oid AND contype<>'n'),
  'indexes',(SELECT jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ci.relname) FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid WHERE i.indrelid=c.oid),
  'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),
  'policies',(SELECT jsonb_agg(polname ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid)
) AS definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`;
const functionCatalog = `SELECT p.proname AS name,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('state_pack_immutable','state_pack_importer_erasure','state_pack_source_identity','state_pack_version_creation','state_pack_dependency_insert') ORDER BY name`;
async function catalog(db: RulesConnection) {
  return {
    tables: (await db.query(tableCatalog, [tables])).rows,
    functions: (await db.query(functionCatalog)).rows,
  };
}
let expected: ReturnType<typeof referenceCatalog> | undefined;
// Tests supply the same catalog from a prebuilt PGlite migration snapshot.
// The owner-run CLI keeps the default disposable-reference path below.
export async function setStatePackSchemaReferenceForTests(db: RulesConnection | null) {
  expected = db ? catalog(db) : undefined;
  await expected;
}
async function referenceCatalog() {
  const db = new PGlite();
  try {
    await db.exec("SET search_path=public,pg_catalog");
    // History is executed ONLY in this disposable PGlite reference.
    for (const name of readdirSync(new URL("../drizzle/", import.meta.url))
      .filter((n) => /^\d{4}_.*\.sql$/.test(n) && n <= migration)
      .sort())
      await db.exec(
        readFileSync(new URL(`../drizzle/${name}`, import.meta.url), "utf8"),
      );
    return await catalog(db);
  } finally {
    await db.close();
  }
}
export async function applyStatePackSchema(db: RulesConnection) {
  expected ??= referenceCatalog();
  const reference = await expected;
  return rulesTransaction(db, async () => {
    const actual = await catalog(db);
    if (actual.tables.length || actual.functions.length) {
      if (canonicalJson(actual) !== canonicalJson(reference))
        throw new Error(
          "Unexpected state pack definitions or partial installation; stop for owner review",
        );
      return "State pack schema already installed; definitions match";
    }
    for (const statement of schemaStatements()) await db.query(statement);
    if (canonicalJson(await catalog(db)) !== canonicalJson(reference))
      throw new Error("Installed state pack definitions do not match");
    return "State pack schema installed; pack import and deployment are separate owner actions";
  });
}
export async function applySchemaCli(
  args: string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (args.length > 1 || args.some((a) => a !== "--apply"))
    throw new Error("Usage: apply-state-pack-schema.ts [--apply]");
  const client = targetClient(env.DATABASE_URL);
  printTarget(client);
  if (!args.includes("--apply")) {
    console.log(
      `DRY RUN: no connection or writes. Owner approval required. ${schemaStatements().length} additive statements.\n${schemaStatements().join("\n")}`,
    );
    return;
  }
  if (!client)
    throw new Error(
      "--apply requires an explicit DATABASE_URL; no .env is loaded",
    );
  await client.connect();
  try {
    console.log(await applyStatePackSchema(client));
  } finally {
    await client.end();
  }
}
if (isMain(import.meta.url))
  applySchemaCli(process.argv.slice(2)).catch(scriptFailed);
