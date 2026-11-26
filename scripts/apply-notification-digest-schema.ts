// Owner-run RLT-56 additive SQL only. Never load env files or replay target history.
import { readFileSync } from "node:fs";
import type { SqlConnection } from "./deal-schema-support";
import { notificationReferenceShape, notificationSchemaShape, notificationTables } from "./apply-notification-schema";
import { isMain, printTarget, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export const migration = "0024_natural_mephistopheles.sql";
export const tables = ["search_changes", "notification_warning_observations", "notification_digest_items"];
// Full predecessor definitions include every older notification table and the
// resources referenced by this delta. No existence-only prerequisite acceptance.
const boundaries = [...notificationTables, ...tables, "searches", "homes", "comments", "steps", "user",
  "rule_review_items", "rule_checks", "rule_status_events", "rule_status_projection", "rule_corrections"];
const statements = () => readFileSync(new URL(`../drizzle/${migration}`, import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean);
let references: Promise<{ before: unknown; after: unknown }> | undefined;
async function expected() {
  return {
    before: await notificationReferenceShape("0023_solid_bullseye.sql", boundaries),
    after: await notificationReferenceShape(migration, boundaries),
  };
}
const same = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const notificationDigestSchemaShape = (db: SqlConnection) => notificationSchemaShape(db,boundaries);

export async function applyNotificationDigestSchema(db: SqlConnection) {
  const reference = await (references ??= expected());
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    const lock = await db.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(104,56) AS locked");
    if (!lock.rows[0]?.locked) throw new SchemaScriptError("Notification capture barrier is held; retry after owner review");
    const actual = await notificationDigestSchemaShape(db);
    if (same(actual,reference.after)) {
      await db.query("COMMIT");
      return {applied:false,migration};
    }
    if (!same(actual,reference.before)) throw new SchemaScriptError("Unexpected notification digest prerequisite or partial definitions; stop for owner review");
    for (const statement of statements()) await db.query(statement);
    if (!same(await notificationDigestSchemaShape(db),reference.after)) throw new SchemaScriptError("Installed notification digest definitions differ; stop for owner review");
    await db.query("COMMIT");
    return {applied:true,migration};
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}

export async function applySchemaCli(args: string[], env: Readonly<Record<string,string|undefined>> = process.env) {
  if (args.length>1 || args.some(arg => arg!=="--apply")) throw new SchemaScriptError("Usage: apply-notification-digest-schema.ts [--apply]");
  printTarget(targetClient(env.DATABASE_URL));
  if (!args.includes("--apply")) {
    console.log(`DRY RUN: no connection or writes. Owner must apply 0023 first and review this additive 0024. Capture stays disabled; no baseline, reminder health or sending changes. Preserve additive data on rollback; disable capture before old writers return.\n${statements().join("\n")}`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL,"realti-rlt56-schema")!;
  await client.connect();
  try { console.log(await applyNotificationDigestSchema(client)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) applySchemaCli(process.argv.slice(2)).catch(schemaScriptFailed);
