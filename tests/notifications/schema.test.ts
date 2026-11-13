import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { applyNotificationSchema, notificationMigration, notificationTables } from "../../scripts/apply-notification-schema";
import { selectNotificationSender } from "../../scripts/select-notification-sender";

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
  it("selects only after explicit disable, drain and usage reconciliation, refusing live leases and attempts", async () => {
    const choice = { origin: "https://sender.example", projectId: "prj_test", expectedGeneration: 0, writersDisabled: true, usageReconciled: true, drained: true };
    expect(await selectNotificationSender(db, choice)).toMatchObject({ dryRun: true });
    expect((await db.query("select * from notification_runtime")).rows).toHaveLength(0);
    await expect(selectNotificationSender(db, { ...choice, writersDisabled: false }, true)).rejects.toThrow();
    expect(await selectNotificationSender(db, choice, true)).toMatchObject({ generation: 1 });
    await db.exec("update notification_runtime set lease_expires_at=now()+interval '5 minutes'");
    await expect(selectNotificationSender(db, { ...choice, expectedGeneration: 1 }, true)).rejects.toThrow(/lease/);
    await db.exec("update notification_runtime set lease_expires_at=null");
    await db.exec("insert into mail_attempts(kind,recipient_hash,hash_key_version) values ('magic_link','synthetic-hash','test1')");
    await expect(selectNotificationSender(db, { ...choice, expectedGeneration: 1 }, true)).rejects.toThrow(/attempt/);
    await db.exec("update mail_attempts set outcome='unknown'; update notification_runtime set pause_reason='daily_quota',paused_until=null");
    expect(await selectNotificationSender(db, { ...choice, expectedGeneration: 1, clearPause: true }, true)).toMatchObject({ generation: 2 });
    expect((await db.query("select pause_reason from notification_runtime")).rows[0]).toEqual({ pause_reason: null });
    expect((await db.query("select outcome from mail_attempts")).rows[0]).toEqual({ outcome: "unknown" });
  });
});
