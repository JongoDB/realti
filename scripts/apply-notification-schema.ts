// Owner only. This applies the reviewed additive SQL, never migration history.
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { cli, executeMigration, transaction, type SqlConnection } from "./deal-schema-support.ts";

export const migration = "0018_email_delivery_foundations.sql";
export const notificationMigration = migration;
export const notificationTables = ["mail_attempts", "mail_suppressions", "mail_webhook_receipts", "notification_deliveries", "notification_opportunities", "notification_preferences", "notification_runtime", "notification_users"];
const sqlText = readFileSync(new URL(`../drizzle/${notificationMigration}`, import.meta.url), "utf8");
const catalogSql = `select c.relname as name, jsonb_build_object(
  'kind',c.relkind,'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  'constraints',(select jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) order by conname) from pg_constraint where conrelid=c.oid and contype <> 'n'),
  'indexes',(select jsonb_agg(jsonb_build_array(ci.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) order by ci.relname) from pg_index i join pg_class ci on ci.oid=i.indexrelid where i.indrelid=c.oid),
  'triggers',(select jsonb_agg(jsonb_build_array(tgname,pg_get_triggerdef(oid),tgenabled) order by tgname) from pg_trigger where tgrelid=c.oid and not tgisinternal),
  'policies',(select jsonb_agg(polname order by polname) from pg_policy where polrelid=c.oid)
) as definition from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[]) order by c.relname`;
const catalog = async (db: SqlConnection) => (await db.query(catalogSql, [notificationTables])).rows;
let reference: Promise<unknown> | undefined;
async function referenceCatalog() {
  // Only this disposable in-memory reference may replay history. The target
  // receives executeMigration(notificationMigration) once, inside one transaction.
  const referenceDb = new PGlite();
  try {
    for (const name of readdirSync(new URL("../drizzle/", import.meta.url)).filter(n => /^\d{4}_.*\.sql$/.test(n) && n <= notificationMigration).sort()) {
      await referenceDb.exec(readFileSync(new URL(`../drizzle/${name}`, import.meta.url), "utf8"));
    }
    return await catalog(referenceDb);
  } finally { await referenceDb.close(); }
}
export async function applyNotificationSchema(db: SqlConnection, apply = false) {
  if (!apply) return { dryRun: true, migration: notificationMigration, tables: notificationTables };
  reference ??= referenceCatalog(); const expected = await reference;
  return transaction(db, async () => {
    const before = await catalog(db);
    if (before.length && JSON.stringify(before) !== JSON.stringify(expected)) throw new Error("Unexpected notification table definitions, including partial installation; stop for owner review");
    if (!before.length) await executeMigration(db, notificationMigration);
    if (JSON.stringify(await catalog(db)) !== JSON.stringify(expected)) throw new Error("Unexpected notification table definitions after apply");
    return { applied: !before.length, migration: notificationMigration };
  });
}
await cli(import.meta.url, sqlText, applyNotificationSchema);
