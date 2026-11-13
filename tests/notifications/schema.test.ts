import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { applyNotificationSchema, notificationMigration, notificationTables } from "../../scripts/apply-notification-schema";

describe("docs/specs/notifications.md", () => {
  let db: PGlite;
  let applied: Awaited<ReturnType<typeof applyNotificationSchema>>;
  beforeAll(async () => {
    db = new PGlite();
    for (const name of readdirSync("drizzle").filter(n => /^\d{4}_.*\.sql$/.test(n) && n < notificationMigration).sort()) {
      await db.exec(readFileSync(`drizzle/${name}`, "utf8"));
    }
  });
  beforeAll(async () => {
    expect(await applyNotificationSchema(db)).toMatchObject({ dryRun: true });
    expect((await db.query("select 1 from pg_tables where tablename = 'mail_attempts'")).rows).toHaveLength(0);
    applied = await applyNotificationSchema(db, true);
  });
  afterAll(async () => { await db?.close(); });
  it("defaults to dry-run, applies only new tables, tolerates a second apply and preserves old-shaped writes and cascades", async () => {
    expect(applied).toMatchObject({ applied: true });
    expect(await applyNotificationSchema(db, true)).toMatchObject({ applied: false });
    await db.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('old-writer','old@example.com',true,now(),now());
      insert into searches (id,owner_user_id,name) values ('11111111-1111-4111-8111-111111111111','old-writer','Old writer');
      insert into notification_preferences (search_id,user_id) values ('11111111-1111-4111-8111-111111111111','old-writer');
      delete from searches where owner_user_id='old-writer'; delete from "user" where id='old-writer';`);
    expect((await db.query("select * from notification_preferences")).rows).toHaveLength(0);
    expect((await db.query("select tablename from pg_tables where schemaname='public' and tablename=any($1::text[])", [notificationTables])).rows).toHaveLength(8);
  });
  it("aborts when an existing notification table's shape differs", async () => {
    await db.exec("alter table mail_attempts add column unexpected_private_payload text");
    await expect(applyNotificationSchema(db, true)).rejects.toThrow(/definitions/);
    await db.exec("alter table mail_attempts drop column unexpected_private_payload");
  });
  it("rejects an opportunity with missing kind-specific bounds", async () => {
    await db.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('bounds','bounds@example.com',true,now(),now());
      insert into searches (id,owner_user_id,name) values ('22222222-2222-4222-8222-222222222222','bounds','Bounds');`);
    await expect(db.query(`insert into notification_opportunities (search_id,user_id,kind,window_start,reporting_from,expires_at,fingerprint)
      values ('22222222-2222-4222-8222-222222222222','bounds','digest',now(),now(),now()+interval '1 day','synthetic')`)).rejects.toThrow();
  });
});
