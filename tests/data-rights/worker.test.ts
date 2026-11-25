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
      expect((await f.client.query("select provider_kind,locator,state from data_rights_cleanup_objects order by provider_kind,locator")).rows).toEqual([
        { provider_kind: "document", locator: "documents/private-original", state: "cleanup_pending" },
        { provider_kind: "photo", locator: "homes/private-photo", state: "cleanup_pending" },
        { provider_kind: "photo_upload", locator: "homes/completed", state: "cleanup_pending" },
        { provider_kind: "photo_upload", locator: "homes/incomplete", state: "cleanup_pending" },
      ]);
      expect(JSON.stringify(out)).not.toMatch(/private|documents\/|homes\//);
    } finally { await f.client.close(); }
  });

  it("refuses live leases, wrong selections, preview election and grace-period targets", async () => {
    const f = await fixture();
    try {
      expect(await runSearchErasureWorker({ db: f.db, authority: { ...authority, projectId: "wrong" } })).toMatchObject({ code: "configuration",quarantined: null });
      expect(await runDataRightsWorker({ db: f.db, origin: authority.origin, env: { TRUST_CLEANUP_ENABLED: "true", VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "fixture" } })).toMatchObject({ code: "disabled",quarantined: null });
      await f.client.query(`update data_rights_runtime set lease_token=gen_random_uuid(),lease_expires_at=now()+interval '330 seconds'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "busy",quarantined: null });
      await f.client.query(`update data_rights_runtime set lease_token=null,lease_expires_at=null`);
      await f.client.query(`update data_deletion_requests set purge_after=now()+interval '1 hour'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "ok", erased: 0,quarantined: 0 });
      expect((await f.client.query("select state from data_deletion_requests")).rows).toEqual([{ state: "pending" }]);
    } finally { await f.client.close(); }
  });

  it("recovers expired claims but refuses an unknown stage without exposing database diagnostics", async () => {
    const f = await fixture();
    try {
      await f.client.query(`update data_deletion_requests set state='erasing',lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 second',generation=6,stage='unknown'`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "inventory", erased: 0 });
      await f.client.query(`update data_deletion_requests set stage='adopt_output_manifests',cursor=null,last_error=null`);
      expect(await runSearchErasureWorker({ db: f.db, authority })).toMatchObject({ code: "ok", erased: 1 });
      expect((await f.db.execute(sql`select last_success_at from data_rights_runtime`)).rows[0].last_success_at).toBeTruthy();
    } finally { await f.client.close(); }
  });
  it("rejects work from an earlier runtime generation after a claim commits", async () => {
    const f = await fixture();
    await f.client.exec(`insert into data_deletion_requests (search_id_snapshot,mutation_id,copy_version,purge_after,last_error)
      values (gen_random_uuid(),gen_random_uuid(),'v1',now(),'inventory')`);
    const transaction = f.db.transaction.bind(f.db);
    let commits = 0;
    const intercepted = vi.spyOn(f.db,"transaction").mockImplementation(async (...args) => {
      const value = await transaction(...args);
      if (++commits === 2) await f.client.query("update data_rights_runtime set generation=generation+1");
      return value;
    });
    try {
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "lease_lost",pages: 0,erased: 0,quarantined: null });
      expect((await f.client.query("select id from searches")).rows).toHaveLength(1);
      expect((await f.client.query("select state,generation from data_deletion_requests where id=$1",[f.requestId])).rows).toEqual([{ state: "erasing",generation: 7 }]);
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

  it("adopts pre-PUT output manifests in stable 100-row pages before cascading any target rows", async () => {
    const f = await fixture();
    try {
      const column = (await f.client.query("select column_name from information_schema.columns where table_name='data_rights_cleanup_objects' and column_name='search_id_snapshot'")).rows;
      expect(column,"pre-PUT manifests survive without a request FK").toHaveLength(1);
      await f.client.query(`insert into data_rights_cleanup_objects (search_id_snapshot,provider_kind,object_id,locator,earliest_safe_delete)
        select $1,'photo',gen_random_uuid(),'homes/converted-output',now() from generate_series(1,205)`, [f.searchId]);
      const other = crypto.randomUUID();
      await f.client.query(`insert into data_rights_cleanup_objects (search_id_snapshot,provider_kind,object_id,locator,earliest_safe_delete)
        values ($1,'photo',gen_random_uuid(),'homes/other-household',now())`, [other]);
      expect((await f.client.query<{ stage: string }>("select stage from data_deletion_requests")).rows[0].stage).toBe("adopt_output_manifests");
      for (let n=1;n<=2;n++) {
        expect(await runSearchErasureWorker({ db: f.db,authority,requestId: f.requestId,maxPages: 1 })).toMatchObject({ code: "ok",rows: 100,erased: 0 });
        expect((await f.client.query<{ count: number }>("select count(*)::int as count from data_rights_cleanup_objects where request_id=$1",[f.requestId])).rows[0].count).toBe(n*100);
        expect((await f.client.query("select id from searches")).rows).toHaveLength(1);
      }
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "ok",erased: 1 });
      expect((await f.client.query<{ count: number }>("select count(*)::int as count from data_rights_cleanup_objects where request_id=$1",[f.requestId])).rows[0].count).toBe(205);
      expect((await f.client.query("select request_id from data_rights_cleanup_objects where search_id_snapshot=$1",[other])).rows).toEqual([{ request_id: null }]);
    } finally { await f.client.close(); }
  });

  it("bounds every transaction to 100 Plan event mutations including implicit self-FK updates", async () => {
    const f = await fixture();
    const parent = "00000000-0000-0000-0000-000000000001";
    try {
      const plan = (await f.client.query<{ id: string }>("insert into plans (search_id) values ($1) returning id",[f.searchId])).rows[0];
      await f.client.query(`insert into plan_events (id,plan_id,actor_role,event,payload)
        values ($1,$2,'buyer','plan.facts_saved','{}')`,[parent,plan.id]);
      await f.client.query(`insert into plan_events (id,plan_id,actor_role,event,payload,parent_event_id)
        select ('10000000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid,$1,'buyer','plan.facts_saved','{}',$2
        from generate_series(1,500) n`,[plan.id,parent]);
      // Install only after seeding: include actual FK-trigger mutations from
      // the production worker, grouped by the database transaction that did them.
      await f.client.exec(`create table plan_event_mutation_audit (transaction_id bigint not null,operation text not null);
        create function audit_plan_event_mutation() returns trigger language plpgsql as $$
        begin insert into plan_event_mutation_audit values (txid_current(),TG_OP); return null; end $$;
        create trigger audit_plan_event_mutation after insert or update or delete on plan_events
          for each row execute function audit_plan_event_mutation()`);
      expect(await runSearchErasureWorker({ db: f.db,authority,requestId: f.requestId })).toMatchObject({ code: "ok",erased: 1 });
      const audit = await f.client.query<{ max_mutations: number }>(`select coalesce(max(changes),0)::int as max_mutations
        from (select transaction_id,count(*)::int as changes from plan_event_mutation_audit group by transaction_id) transactions`);
      expect(audit.rows[0].max_mutations,"includes implicit ON DELETE SET NULL updates").toBeLessThanOrEqual(100);
      expect((await f.client.query("select operation,count(*)::int as changes from plan_event_mutation_audit group by operation order by operation")).rows)
        .toEqual([{ operation: "DELETE",changes: 501 },{ operation: "UPDATE",changes: 500 }]);
      expect((await f.client.query("select id from plan_events")).rows).toHaveLength(0);
    } finally { await f.client.close(); }
  });

  it.each(["invalid_stage","root_mismatch"] as const)("quarantines the oldest %s request while continuing healthy due work until an operator clears it", async failure => {
    const f = await fixture();
    const healthySearch = crypto.randomUUID(),healthyRequest = crypto.randomUUID();
    try {
      await f.client.query(`update data_deletion_requests set purge_after=now()-interval '2 days',stage=$1 where id=$2`,[failure === "invalid_stage" ? "unknown" : "adopt_output_manifests",f.requestId]);
      if (failure === "root_mismatch") await f.client.query("update searches set deletion_request_id=gen_random_uuid() where id=$1",[f.searchId]);
      await f.client.query("insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Healthy',$2)",[healthySearch,healthyRequest]);
      await f.client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,'owner',gen_random_uuid(),'v1',now()-interval '1 day')`,[healthyRequest,healthySearch]);
      // The first discovery and every later run report the persistent count.
      // Healthy processing still advances the global heartbeat.
      await f.client.exec("update data_rights_runtime set last_success_at='2020-01-01T00:00:00Z'");
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "inventory",erased: 1,quarantined: 1 });
      expect((await f.client.query<{ advanced: boolean }>("select last_success_at>'2020-01-01T00:00:00Z'::timestamptz as advanced from data_rights_runtime")).rows[0].advanced).toBe(true);
      expect((await f.client.query("select id from searches")).rows).toEqual([{ id: f.searchId }]);
      expect((await f.client.query("select last_error,lease_token,lease_expires_at from data_deletion_requests where id=$1",[f.requestId])).rows)
        .toEqual([{ last_error: "inventory",lease_token: null,lease_expires_at: null }]);
      await f.client.exec("update data_rights_runtime set last_success_at='2020-01-01T00:00:00Z'");
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "inventory",erased: 0,quarantined: 1 });
      expect((await f.client.query<{ advanced: boolean }>("select last_success_at>'2020-01-01T00:00:00Z'::timestamptz as advanced from data_rights_runtime")).rows[0].advanced).toBe(true);
      // Repairing its shape alone must not silently remove the quarantine.
      await f.client.query("update searches set deletion_request_id=$1 where id=$2",[f.requestId,f.searchId]);
      await f.client.query("update data_deletion_requests set stage='adopt_output_manifests',cursor=null where id=$1",[f.requestId]);
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "inventory",erased: 0,quarantined: 1 });
      expect((await f.client.query("select last_error from data_deletion_requests where id=$1",[f.requestId])).rows).toEqual([{ last_error: "inventory" }]);
      await f.client.query("update data_deletion_requests set last_error=null where id=$1",[f.requestId]);
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "ok",erased: 1,quarantined: 0 });
    } finally { await f.client.close(); }
  });

  it("preserves a database error and the quarantine count without advancing the heartbeat", async () => {
    const f = await fixture();
    const otherSearch = crypto.randomUUID(),otherRequest = crypto.randomUUID();
    try {
      await f.client.exec(`update data_deletion_requests set last_error='inventory';
        update data_rights_runtime set last_success_at='2020-01-01T00:00:00Z'`);
      await f.client.query("insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Other',$2)",[otherSearch,otherRequest]);
      await f.client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,gen_random_uuid(),'database-failure-control',now()-interval '1 day')`,[otherRequest,otherSearch]);
      await f.client.exec(`create function fail_other_claim() returns trigger language plpgsql as $$
        begin if old.copy_version='database-failure-control' and new.state='erasing' then raise exception 'fixture failure'; end if; return new; end $$;
        create trigger fail_other_claim before update on data_deletion_requests for each row execute function fail_other_claim()`);
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "database",erased: 0,quarantined: 1 });
      expect((await f.client.query<{ unchanged: boolean }>("select last_success_at='2020-01-01T00:00:00Z'::timestamptz as unchanged from data_rights_runtime")).rows[0].unchanged).toBe(true);
    } finally { await f.client.close(); }
  });

  it("does not claim a verified count after losing the request lease even if the runtime lease remains valid", async () => {
    const f = await fixture();
    await f.client.exec(`insert into data_deletion_requests (search_id_snapshot,mutation_id,copy_version,purge_after,last_error)
      values (gen_random_uuid(),gen_random_uuid(),'v1',now(),'inventory')`);
    const transaction = f.db.transaction.bind(f.db);
    let commits = 0;
    const intercept = vi.spyOn(f.db,"transaction").mockImplementation(async (...args) => {
      const value = await transaction(...args);
      if (++commits === 2) await f.client.query("update data_deletion_requests set lease_token=gen_random_uuid() where id=$1",[f.requestId]);
      return value;
    });
    try {
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "lease_lost",quarantined: null,erased: 0 });
      expect((await f.client.query("select last_success_at from data_rights_runtime")).rows).toEqual([{ last_success_at: null }]);
    } finally { intercept.mockRestore(); await f.client.close(); }
  });

  it("leaves the count unknown when the database fails before a lease is acquired", async () => {
    const f = await fixture();
    try {
      await f.client.exec("drop table data_rights_runtime");
      expect(await runSearchErasureWorker({ db: f.db,authority })).toMatchObject({ code: "database",quarantined: null });
    } finally { await f.client.close(); }
  });

});
