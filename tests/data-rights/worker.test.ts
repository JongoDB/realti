import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "../../lib/db/client";
import { runDataRightsWorker, runSearchErasureWorker } from "../../lib/data-rights/worker";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

const authority = { origin: "https://realti.example", projectId: "fixture" };
async function fixture(count = 1) {
  const client = await createTestDatabase();
  const db = drizzle(client) as unknown as AppDatabase;
  const searchId = crypto.randomUUID(), requestId = crypto.randomUUID(), homeId = crypto.randomUUID();
  await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
    insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',7)`);
  await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','private-name-canary',$2)`, [searchId, requestId]);
  await client.query(`insert into homes (id,search_id,saved_by_user_id,source,source_url,canonical_url) values ($1,$2,'owner','other','https://example.com','https://example.com')`, [homeId, searchId]);
  await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,requester_user_id_snapshot,mutation_id,copy_version,requested_at,purge_after)
    values ($1,$2,$2,'owner','owner',gen_random_uuid(),'search-deletion-v1',now()-interval '8 days',now()-interval '1 day')`, [requestId, searchId]);
  await client.query(`insert into comments (home_id,author_user_id,author_role,body) select $1,'owner','buyer','private-body-canary' from generate_series(1,$2::int)`, [homeId, count]);
  return { client, db, searchId, requestId, homeId };
}

describe("docs/specs/data-rights.md", () => {
  it("resumes stable pages of at most 100, erases the root last and keeps owner recovery while cleanup remains unfinished", async () => {
    const f = await fixture(205);
    try {
      const first = await runSearchErasureWorker({ db: f.db, authority, requestId: f.requestId, maxPages: 1 });
      expect(first).toMatchObject({ code: "ok", pages: 1, erased: 0 });
      expect((await f.client.query("select id from searches")).rows).toHaveLength(1);
      await f.client.query(`update data_deletion_requests set stage='erase_comments',cursor=null where id=$1`, [f.requestId]);
      const batch = await runSearchErasureWorker({ db: f.db, authority, requestId: f.requestId, maxPages: 1 });
      expect(batch).toMatchObject({ code: "ok", rows: 100, pages: 1 });
      expect((await f.client.query("select id from comments")).rows).toHaveLength(105);
      const done = await runSearchErasureWorker({ db: f.db, authority, requestId: f.requestId });
      expect(done.code).toBe("ok"); expect(done.erased).toBe(1);
      expect((await f.client.query("select id from searches")).rows).toHaveLength(0);
      expect((await f.client.query("select state,stage,search_id,requester_user_id,requester_user_id_snapshot from data_deletion_requests")).rows).toEqual([
        { state: "cleanup_pending", stage: "database_erased", search_id: null, requester_user_id: "owner", requester_user_id_snapshot: "owner" },
      ]);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "ok", erased: 0 });
    } finally { await f.client.close(); }
  });

  it("persists photo, incomplete-upload and Document locators before cascading, even without Blob credentials", async () => {
    const f = await fixture();
    try {
      await f.client.query(`insert into photos (home_id,storage_key,content_type,byte_size,position,uploaded_by_user_id) values ($1,'homes/private-photo','image/webp',1,0,'owner');
        `, [f.homeId]);
      await f.client.query(`insert into photo_uploads (home_id,uploaded_by_user_id,storage_key,declared_content_type,declared_byte_size) values ($1,'owner','homes/incomplete','image/webp',1),($1,'owner','homes/completed','image/webp',1)`, [f.homeId]);
      await f.client.query(`update photo_uploads set completed_at=now() where storage_key='homes/completed'`);
      await f.client.query(`insert into plans (search_id) values ($1)`, [f.searchId]);
      await f.client.query(`insert into documents (plan_id,type,title,storage_ref) select id,'inspection_report','private-title-canary','documents/private-original' from plans`);
      const out = await runSearchErasureWorker({ db: f.db, authority });
      expect(out).toMatchObject({ code: "ok", erased: 1 });
      expect((await f.client.query("select provider_kind,locator,state from data_rights_cleanup_objects order by provider_kind")).rows).toEqual([
        { provider_kind: "document", locator: "documents/private-original", state: "cleanup_pending" },
        { provider_kind: "photo", locator: "homes/private-photo", state: "cleanup_pending" },
        { provider_kind: "photo_upload", locator: "homes/incomplete", state: "cleanup_pending" },
      ]);
      expect(JSON.stringify(out)).not.toMatch(/private|documents\/|homes\//);
    } finally { await f.client.close(); }
  });

  it("refuses live leases, wrong selections, preview election and grace-period targets", async () => {
    const f = await fixture();
    try {
      expect(await runSearchErasureWorker({ db: f.db, authority: { ...authority, projectId: "wrong" } })).toMatchObject({ code: "configuration" });
      expect(await runDataRightsWorker({ db: f.db, origin: authority.origin, env: { TRUST_CLEANUP_ENABLED: "true", VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "fixture" } })).toMatchObject({ code: "disabled" });
      await f.client.query(`update data_rights_runtime set lease_token=gen_random_uuid(),lease_expires_at=now()+interval '330 seconds'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "busy" });
      await f.client.query(`update data_rights_runtime set lease_token=null,lease_expires_at=null`);
      await f.client.query(`update data_deletion_requests set purge_after=now()+interval '1 hour'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "ok", erased: 0 });
      expect((await f.client.query("select state from data_deletion_requests")).rows).toEqual([{ state: "pending" }]);
    } finally { await f.client.close(); }
  });

  it("recovers expired claims but refuses an unknown stage without exposing database diagnostics", async () => {
    const f = await fixture();
    try {
      await f.client.query(`update data_deletion_requests set state='erasing',lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 second',generation=6,stage='unknown'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "inventory", erased: 0 });
      await f.client.query(`update data_deletion_requests set stage='manifest_photos'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "ok", erased: 1 });
      expect((await f.db.execute(sql`select last_success_at from data_rights_runtime`)).rows[0].last_success_at).toBeTruthy();
    } finally { await f.client.close(); }
  });
  it("rejects work from an earlier runtime generation after a claim commits", async () => {
    const f = await fixture();
    const transaction = f.db.transaction.bind(f.db);
    let commits = 0;
    const intercepted = vi.spyOn(f.db,"transaction").mockImplementation(async (...args) => {
      const value = await transaction(...args);
      if (++commits === 2) await f.client.query("update data_rights_runtime set generation=generation+1");
      return value;
    });
    try {
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "lease_lost",pages: 0,erased: 0 });
      expect((await f.client.query("select id from searches")).rows).toHaveLength(1);
      expect((await f.client.query("select state,generation from data_deletion_requests")).rows).toEqual([{ state: "erasing",generation: 7 }]);
    } finally { intercepted.mockRestore(); await f.client.close(); }
  });

  it("prunes terminal requests after 35 days while unfinished cleanup remains fenced and retained", async () => {
    const f = await fixture();
    try {
      await f.client.exec("update data_deletion_requests set state='cancelled',cancelled_at=now()-interval '36 days'; update searches set deletion_request_id=null");
      const unfinished = crypto.randomUUID();
      await f.client.query(`insert into data_deletion_requests (id,search_id_snapshot,mutation_id,copy_version,state,stage,purge_after,database_erased_at)
        values ($1,gen_random_uuid(),gen_random_uuid(),'v1','cleanup_pending','database_erased',now()-interval '50 days',now()-interval '40 days')`, [unfinished]);
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "ok",erased: 0 });
      expect((await f.client.query("select id from data_deletion_requests")).rows).toEqual([{ id: unfinished }]);
    } finally { await f.client.close(); }
  });

});
