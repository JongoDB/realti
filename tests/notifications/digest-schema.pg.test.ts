// Explicit, exclusively allocated disposable PG17 only. Never a shared fallback.
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { applyNotificationDigestSchema, migration, notificationDigestSchemaShape, tables } from "../../scripts/apply-notification-digest-schema";
import { historicalDatabase } from "../state-rules/storage-fixtures";
import { hardeningDatabaseUrl } from "../concurrency/postgres";

function target() {
  const explicit=process.env.RLT56_SCHEMA_DATABASE_URL;
  if(!explicit) throw new Error("Explicit RLT56_SCHEMA_DATABASE_URL required");
  return hardeningDatabaseUrl({ ...process.env, HARDENING_TEST_DATABASE_URL: explicit });
}
async function connect() {
  const db=new Client({connectionString:target(),connectionTimeoutMillis:3000});await db.connect();
  const guard=(await db.query("SELECT current_database() AS db,current_user AS role,current_setting('server_version_num') AS version")).rows[0];
  if(guard.db!=="realti_ci_hardening" || !guard.version.startsWith("17")) {await db.end();throw new Error("Not the owned PG17 schema fixture");}
  return db;
}
async function inventory(db:Client) {
  const names=(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT(tablename=ANY($1::text[])) ORDER BY tablename",[tables])).rows.map(r=>r.tablename as string);
  const rows=[];
  for (const name of names) rows.push({name,count:(await db.query(`SELECT count(*)::int AS n FROM public."${name.replaceAll('"','""')}"`)).rows[0].n});
  return rows;
}
describe.skipIf(process.env.RLT56_SCHEMA_POSTGRES!=="1")("docs/specs/notifications.md — RLT-56 owned PG17 schema",()=>{
  it("installs fresh twice, preserves older rows, proves rollback/shared barrier and complete PGlite parity",async()=>{
    const db=await connect();let other:Client|undefined;
    const lite=await historicalDatabase();
    try {
      // Only an empty, guarded disposable fixture may bootstrap canonical
      // prerequisites. No migration table or migrator runs on any target.
      if(!(await db.query("SELECT 1 FROM pg_tables WHERE schemaname='public' LIMIT 1")).rows.length) {
        for(const file of readdirSync(new URL("../../drizzle/",import.meta.url)).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&n<migration).sort())
          await db.query(readFileSync(new URL(`../../drizzle/${file}`,import.meta.url),"utf8"));
      }
      const old=await inventory(db);
      const present=(await db.query("SELECT to_regclass('public.search_changes') AS name")).rows[0].name;
      if(!present) {
        const before=await notificationDigestSchemaShape(db);
        await expect(applyNotificationDigestSchema({query:async<T>(sql:string,params?:unknown[])=>{
          if(/ADD COLUMN "capture_protocol"/.test(sql)) throw new Error("fixture apply interruption");
          return {rows:(await db.query(sql,params)).rows as T[]};
        }})).rejects.toThrow("fixture apply interruption");
        expect(await notificationDigestSchemaShape(db)).toEqual(before);
      }
      expect(await applyNotificationDigestSchema(db)).toMatchObject({applied:!present});
      expect(await applyNotificationDigestSchema(db)).toMatchObject({applied:false});
      expect(await notificationDigestSchemaShape(db)).toEqual(await notificationDigestSchemaShape(lite));
      other=await connect();
      await other.query("BEGIN");await other.query("SELECT pg_advisory_xact_lock_shared(104,56)");
      await expect(applyNotificationDigestSchema(db)).rejects.toThrow(/barrier is held/);
      await other.query("ROLLBACK");
      await other.query("BEGIN");await other.query("SELECT pg_advisory_xact_lock(104,56)");
      expect((await db.query("SELECT pg_try_advisory_xact_lock_shared(104,56) AS locked")).rows[0].locked).toBe(false);
      await other.query("ROLLBACK");
      const index=(await db.query("SELECT pg_get_indexdef('public.search_changes_time_idx'::regclass) AS definition")).rows[0].definition;
      try {await db.query("DROP INDEX search_changes_time_idx");await expect(applyNotificationDigestSchema(db)).rejects.toThrow(/definitions/);}
      finally {await db.query(index);}
      expect(await applyNotificationDigestSchema(db)).toMatchObject({applied:false});
      await db.query("BEGIN");
      try {
        await db.query("INSERT INTO notification_runtime(id) VALUES(1) ON CONFLICT DO NOTHING");
        await db.query("SAVEPOINT invalid_capture");
        await expect(db.query("UPDATE notification_runtime SET capture_protocol=1,capture_generation=NULL,capture_started_at=NULL")).rejects.toThrow(/capture_state/);
        await db.query("ROLLBACK TO SAVEPOINT invalid_capture");
        await db.query("UPDATE notification_runtime SET capture_protocol=1,capture_generation=1,capture_started_at=clock_timestamp()");
      } finally {await db.query("ROLLBACK");}
      expect(await inventory(db)).toEqual(old);
    } finally {await other?.query("ROLLBACK");await other?.end();await lite.close();await db.end();}
  });
});
