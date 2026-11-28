import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import type { AppDatabase } from "../../lib/db/client";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";
import { erasedScopeTables } from "../../lib/data-rights/erasure";
import { planEventNames } from "../../lib/plans/model";
import { seed } from "../deals/fixtures";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

const authority = { origin: "https://realti.example", projectId: "fixture" };
describe("docs/specs/data-rights.md", () => {
  it("registers every existing scope FK and actor FK with an erasure or explicit retention decision", async () => {
    const db = await createTestDatabase();
    try {
      const scopeTables = new Set(["searches", ...erasedScopeTables]);
      const references = (await db.query<{ source: string; target: string }>(`select child.relname as source,parent.relname as target
        from pg_constraint k join pg_class child on child.oid=k.conrelid join pg_class parent on parent.oid=k.confrelid
        where k.contype='f' and child.relnamespace='public'::regnamespace`)).rows;
      const operational = new Set(["data_deletion_requests", "data_rights_cleanup_objects"]);
      expect(references.filter(fk => scopeTables.has(fk.target) && !scopeTables.has(fk.source) && !operational.has(fk.source))).toEqual([]);
      const retainedActorTables = new Set(["session", "account", "passkey", "state_pack_releases", "notification_users", "data_deletion_requests", "rule_review_items", "rule_corrections", "rule_status_events", "rule_status_projection"]);
      expect(references.filter(fk => fk.target === "user" && !scopeTables.has(fk.source) && !retainedActorTables.has(fk.source))).toEqual([]);
      // Shared public audit survives erasure; every actor FK is nullable SET NULL.
      // Account-phase adapter: eraseAccountCorrections (data-rights/account-corrections).
      // TRUST calls it before deleteUser; 0023 SET NULL also scrubs as a fallback.
      // correction-erasure tests cover both orders; review-queue proves export privacy.
      const ruleActors=(await db.query<{source:string;column:string;action:string;nullable:boolean}>(`SELECT child.relname AS source,a.attname AS column,k.confdeltype AS action,NOT a.attnotnull AS nullable
        FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid JOIN pg_class parent ON parent.oid=k.confrelid
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey)
        WHERE k.contype='f' AND parent.relname='user' AND child.relname=ANY($1::text[]) ORDER BY source,"column"`,[["rule_review_items","rule_corrections","rule_status_events","rule_status_projection"]])).rows;
      expect(ruleActors).toEqual([
        {source:"rule_corrections",column:"resolved_by",action:"n",nullable:true},
        {source:"rule_corrections",column:"submitter_id",action:"n",nullable:true},
        {source:"rule_review_items",column:"resolved_by",action:"n",nullable:true},
        {source:"rule_status_events",column:"actor_id",action:"n",nullable:true},
        {source:"rule_status_projection",column:"confirmed_by",action:"n",nullable:true},
      ]);
    } finally { await db.close(); }
  });

  it("registers correction cleanup only in the future account phase",async()=>{
    const inventory=await import("../../lib/data-rights/erasure");
    const steps="accountErasureSteps" in inventory?inventory.accountErasureSteps:undefined;
    const {eraseAccountCorrections}=await import("../../lib/data-rights/account-corrections");
    expect(steps).toEqual([{table:"rule_corrections",phase:"account_cleanup",apply:eraseAccountCorrections}]);
    expect(inventory.erasureStages.some(stage=>stage.table==="rule_corrections")).toBe(false);
  });

  it("erases populated legacy, CORE, PLAN, OFFER, home-facts and NOTIFY storage while another household and public data survive", async () => {
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    try {
      const ids = await seed(client);
      const requestId = crypto.randomUUID();
      await client.query(`insert into data_rights_runtime (worker_origin,project_id,generation) values ($1,$2,1)`, [authority.origin,authority.projectId]);
      await client.query(`update searches set deletion_request_id=$1 where id=$2`, [requestId, ids.search]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,$3,gen_random_uuid(),'v1',now()-interval '1 day')`, [requestId,ids.search,ids.buyer]);
      await client.query(`insert into photos (home_id,storage_key,content_type,byte_size,position,uploaded_by_user_id) values ($1,'homes/inventory-photo','image/webp',1,0,$2)`, [ids.home,ids.buyer]);
      await client.query(`insert into photo_uploads (home_id,storage_key,declared_content_type,declared_byte_size,uploaded_by_user_id) values ($1,'homes/inventory-upload','image/webp',1,$2)`, [ids.home,ids.buyer]);
      await client.query(`update documents set storage_ref='documents/inventory-original' where id=$1`, [ids.document]);
      // RLT-60a: a published file reference and an upload intent are household data; the stored object survives for disposal.
      const objectId = crypto.randomUUID();
      await client.query(`insert into document_objects (id,plan_id,locator,upload_id,uploaded_at,sha256,mime_type,byte_size,page_count,check_version,verified_at,state)
        values ($1,$2,'documents/inventory-original',gen_random_uuid(),now(),repeat('a',64),'application/pdf',1,1,'v1',now(),'available')`, [objectId,ids.plan]);
      await client.query(`insert into document_files (document_id,object_id,check_version) values ($1,$2,'v1')`, [ids.document,objectId]);
      await client.query(`insert into document_uploads (id,document_id,plan_id,uploader_user_id,object_path,declared_size,category,confirmation_version,confirmed_at,state)
        values (gen_random_uuid(),$1,$2,$3,$4,1,'disclosure','v1',now(),'uploaded')`, [ids.document,ids.plan,ids.buyer,`documents/${crypto.randomUUID()}/${crypto.randomUUID()}.pdf`]);
      await client.query(`insert into criteria (search_id,polarity,field,operator,value,position,created_by_user_id) values ($1,'must_have','city','eq','"Private city"',0,$2)`, [ids.search,ids.buyer]);
      await client.query(`insert into votes (home_id,user_id,vote,voter_role,note) values ($1,$2,'yes','buyer','private-vote')`, [ids.home,ids.buyer]);
      await client.query(`insert into household_notes (home_id,author_user_id,author_role,body) values ($1,$2,'buyer','private-note')`, [ids.home,ids.buyer]);
      await client.query(`insert into comments (home_id,author_user_id,author_role,body,deleted_at) values ($1,$2,'buyer','private-removed-comment',now())`, [ids.home,ids.buyer]);
      await client.query(`insert into offer_intent_events (offer_intent_id,to_status,action,actor_user_id) values ($1,'draft','create',$2)`, [ids.offer,ids.buyer]);
      await client.query(`insert into property_fact_sources (home_id,source_id,schema_version,input_key,status,facts) values ($1,'fcc.fixed',1,$2,'ready','{"private":true}')`, [ids.home,'a'.repeat(64)]);
      await client.query(`insert into plan_events (plan_id,step_id,actor_user_id,actor_role,event,payload) values ($1,$2,$3,'buyer',$4,'{}')`, [ids.plan,ids.open,ids.buyer,planEventNames[0]]);
      await client.query(`insert into plan_step_origins (step_id,plan_id,context_key,origin_kind,semantic_key,phase,input_hash,generated_fields)
        values ($1,$2,'household','national','inventory','pre_offer',$3,'{}')`, [ids.open,ids.plan,'a'.repeat(64)]);
      await client.query(`insert into notification_preferences (search_id,user_id) values ($1,$2)`, [ids.search,ids.buyer]);
      const deliveryId = crypto.randomUUID();
      await client.query(`insert into notification_deliveries (id,search_id,user_id,batch_on,expires_at,counts,provider_id) values ($1,$2,$3,current_date,now()+interval '1 day','{}','private-provider')`, [deliveryId,ids.search,ids.buyer]);
      await client.query(`insert into notification_opportunities (search_id,user_id,kind,step_id,due_on,lead,expires_at,fingerprint,envelope_id)
        values ($1,$2,'reminder',$3,current_date,0,now()+interval '1 day','private-fingerprint',$4)`, [ids.search,ids.buyer,ids.open,deliveryId]);
      await client.query(`insert into search_changes(search_id,kind,origin_id,home_id,capture_generation,actor_user_id)
        values ($1,'home.added',$2,$2,1,$3)`,[ids.search,ids.home,ids.buyer]);
      await client.query(`insert into notification_warning_observations(step_id,warning_kind,present,evidence_revision,capture_generation,first_observed_at,observed_at)
        values ($1,'retired',false,repeat('a',64),1,now(),now())`,[ids.open]);
      await client.query(`insert into notification_digest_items(search_id,user_id,source,event_id,opportunity_id,envelope_id)
        select $1,$2,'search_changes',gen_random_uuid(),id,$3 from notification_opportunities where search_id=$1`,[ids.search,ids.buyer,deliveryId]);
      await client.query(`insert into mail_attempts (envelope_id,kind,user_id,recipient_hash,hash_key_version,provider_id) values ($1,'notification',$2,'opaque-hmac','fixture','private-provider')`, [deliveryId,ids.buyer]);
      await client.exec(`insert into census_cooldown (key,retry_after) values ('geocoder',now()) on conflict do nothing`);
      for (const table of erasedScopeTables) expect((await client.query(`select 1 from "${table}" limit 1`)).rows.length, `${table} fixture populated`).toBe(1);
      const beforeOther = (await client.query("select facts from plans where id=$1", [ids.plan2])).rows;
      expect(await runSearchErasureWorker({ db, authority })).toMatchObject({ code: "ok", erased: 1 });
      const remaining: Record<string, number> = { memberships: 1, plans: 1, deals: 1, participants: 1, steps: 1, mail_attempts: 1 };
      for (const table of erasedScopeTables) expect((await client.query<{ n: number }>(`select count(*)::int as n from "${table}"`)).rows[0].n, `${table} remaining`).toBe(remaining[table] ?? 0);
      expect((await client.query("select facts from plans where id=$1", [ids.plan2])).rows).toEqual(beforeOther);
      expect((await client.query("select id from searches")).rows).toEqual([{ id: ids.search2 }]);
      expect((await client.query('select id from "user"')).rows).toHaveLength(4);
      expect((await client.query("select 1 from census_cooldown")).rows).toHaveLength(1);
      expect((await client.query("select user_id,envelope_id,provider_id from mail_attempts")).rows).toEqual([{ user_id: null,envelope_id: null,provider_id: null }]);
      expect((await client.query("select 1 from data_rights_cleanup_objects")).rows).toHaveLength(3);
      expect((await client.query("select locator,state from document_objects")).rows).toEqual([{ locator: "documents/inventory-original", state: "available" }]);
    } finally { await client.close(); }
  });
});
