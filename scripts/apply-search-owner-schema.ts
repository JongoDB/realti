// Owner-run schema step. No env loading, history replay, or backfill.
import { readFileSync } from "node:fs";
import type { RulesConnection } from "../lib/state-rules/persistence";
import { isMain, printTarget, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export const migration = "0020_cool_expediter.sql";
export const schemaStatements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean);

async function state(db: RulesConnection) {
  const constraints = (await db.query<{ definition: string; validated: boolean; kind: string }>(`select pg_get_constraintdef(oid) as definition, convalidated as validated, contype as kind
    from pg_constraint where conrelid=to_regclass('public.searches') and conname='searches_owner_user_id_unique'`)).rows;
  const indexes = (await db.query<{ name: string; definition: string; valid: boolean; ready: boolean }>(`select c.relname as name, pg_get_indexdef(i.indexrelid) as definition, i.indisvalid as valid, i.indisready as ready
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_index i on i.indexrelid=c.oid
    where n.nspname='public' and c.relname=any($1::text[]) order by c.relname`, [["invitations_inviter_created_idx", "searches_owner_user_id_idx"]])).rows;
  const before = constraints.length === 1 && constraints[0].definition === "UNIQUE (owner_user_id)" && constraints[0].validated && constraints[0].kind === "u" && indexes.length === 0;
  const definitions = [
    "CREATE INDEX invitations_inviter_created_idx ON public.invitations USING btree (invited_by_user_id, created_at)",
    "CREATE INDEX searches_owner_user_id_idx ON public.searches USING btree (owner_user_id)",
  ];
  const after = constraints.length === 0 && indexes.length === 2 && indexes.every((index, i) => index.valid && index.ready && index.definition === definitions[i]);
  return { before, after };
}

export async function applySearchOwnerSchema(db: RulesConnection) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='30s'");
    await db.query("SELECT pg_advisory_xact_lock(134,2)");
    const current = await state(db);
    if (!current.before && !current.after) throw new SchemaScriptError("Unexpected search owner schema state; stop for owner review");
    if (!current.after) {
      for (const statement of schemaStatements()) await db.query(statement);
      if (!(await state(db)).after) throw new SchemaScriptError("Installed search owner schema definitions do not match; stop for owner review");
    }
    await db.query("COMMIT");
    return current.after ? "Search owner schema already installed; definitions match" : "Search owner schema installed; apply before code deploys anywhere";
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function applySchemaCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  if (args.length > 1 || args.some(arg => arg !== "--apply")) throw new SchemaScriptError("Usage: apply-search-owner-schema.ts [--apply]");
  const client = targetClient(env.DATABASE_URL, "realti-rlt134b-owner-schema");
  printTarget(client);
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Owner reviews and applies before deploying.\n${schemaStatements().join("\n")}`);
    return;
  }
  if (!client) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  await client.connect();
  try { console.log(await applySearchOwnerSchema(client)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
