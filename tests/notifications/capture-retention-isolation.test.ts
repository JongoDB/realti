vi.mock("../../lib/env-runtime",()=>import("../helpers/local-env"));
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import * as logging from "../../lib/log";
import type { CaptureCleanupFailure } from "../../lib/notifications/capture-retention";
import { captureLogStreams } from "../helpers/log-streams";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { seed } from "../deals/fixtures";

const api=()=>import("../../lib/notifications/capture-retention");
const now=new Date("2026-11-26T12:00:00Z");
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
describe("docs/specs/notifications.md — RLT-56 Part 2 retention row isolation",()=>{
  let client:PGlite;let db:AppDatabase;let ids:Awaited<ReturnType<typeof seed>>;
  let mutations:{query:string;params:unknown[]}[];let budget:()=>boolean;let afterMutation:((params:unknown[])=>void)|undefined;
  beforeEach(async()=>{
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(now);
    client=await createTestDatabase();ids=await seed(client);mutations=[];budget=()=>true;afterMutation=undefined;
    db=drizzle(client,{schema,logger:{logQuery(query,params){
      if(/^(delete from "search_changes"|update "notification_digest_items")/i.test(query)) {
        mutations.push({query,params});afterMutation?.(params);
      }
    }}}) as unknown as AppDatabase;
  });
  afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();setTestDb(null);await client?.close();vi.useRealTimers();});
  async function journal(n=3) {
    for(let k=1;k<=n;k++) await client.query("INSERT INTO search_changes(id,search_id,kind,origin_id,home_id,capture_generation,occurred_at) VALUES($1,$2,'home.updated',gen_random_uuid(),$3,1,'2026-10-01T12:00Z')",[id(k),ids.search,ids.home]);
  }
  async function itemTimes() {
    const envelope=crypto.randomUUID();const opportunity=crypto.randomUUID();
    await client.query("INSERT INTO notification_deliveries(id,search_id,user_id,batch_on,expires_at) VALUES($1,$2,$3,'2026-11-23','2026-11-24T00:00Z')",[envelope,ids.search,ids.buyer]);
    await client.query("INSERT INTO notification_opportunities(id,search_id,user_id,kind,window_start,window_end,reporting_from,expires_at,fingerprint) VALUES($1,$2,$3,'digest','2026-11-16T11:45Z','2026-11-23T11:45Z','2026-11-16T11:45Z','2026-11-30T11:45Z','fixture')",[opportunity,ids.search,ids.buyer]);
    for(let k=1;k<=3;k++) await client.query("INSERT INTO notification_digest_items(search_id,user_id,source,event_id,opportunity_id,envelope_id,occurred_at,outcome,attempted_at) VALUES($1,$2,'search_changes',$3,$4,$5,'2026-10-01T12:00Z','unknown','2026-11-23T12:00Z')",[ids.search,ids.buyer,id(k),opportunity,envelope]);
  }
  async function poisonJournal(poison=id(2)) {
    await client.exec(`CREATE FUNCTION pg_temp.refuse_journal_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.id='${poison}'::uuid THEN RAISE EXCEPTION 'PRIVATE-RETENTION-CANARY SQL token=secret@example.invalid'; END IF;
      RETURN OLD; END $$;
      CREATE TRIGGER refuse_journal_cleanup BEFORE DELETE ON search_changes FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse_journal_cleanup()`);
  }
  async function poisonItem() {
    await client.exec(`CREATE FUNCTION pg_temp.refuse_item_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.event_id='${id(2)}'::uuid AND OLD.source='search_changes' AND NEW.occurred_at IS NULL THEN RAISE EXCEPTION 'PRIVATE-ITEM-CANARY SQL token=secret@example.invalid'; END IF;
      RETURN NEW; END $$;
      CREATE TRIGGER refuse_item_cleanup BEFORE UPDATE ON notification_digest_items FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse_item_cleanup()`);
  }
  it("keeps successful journal deletes and item cleanup durable around one failed journal row, with fixed private diagnostics",async()=>{
    await journal();await itemTimes();await poisonJournal();
    const streams=captureLogStreams();const logs=vi.spyOn(logging,"logEvent");
    try {
      const {cleanupCaptureBatch}=await api();
      await expect(cleanupCaptureBatch({db,now})).resolves.toEqual({changes:2,itemTimes:3,complete:false,failures:[{kind:"change",id:id(2)}]});
      expect((await client.query("SELECT id FROM search_changes ORDER BY id")).rows).toEqual([{id:id(2)}]);
      expect((await client.query("SELECT event_id FROM notification_digest_items WHERE occurred_at IS NULL")).rows).toHaveLength(3);
      expect(logs.mock.calls.map(([event])=>event)).toEqual([{event:"notification.failed",msg:"",code:"unknown"}]);
      const output=streams.lines().join("\n");
      expect(output).toContain("notification.failed");
      for(const value of ["PRIVATE-RETENTION-CANARY","secret@example.invalid",id(2),ids.buyer,ids.search,"RAISE EXCEPTION"])
        expect(output).not.toContain(value);
      await client.exec("DROP TRIGGER refuse_journal_cleanup ON search_changes");
      expect(await cleanupCaptureBatch({db,now})).toEqual({changes:1,itemTimes:0,complete:true});
    } finally {logs.mockRestore();streams.restore();}
  });
  it("isolates a failed item timestamp without losing other updates or changing consumed keys and outcomes",async()=>{
    await journal(1);await itemTimes();await poisonItem();
    const before=(await client.query("SELECT event_id,outcome,attempted_at FROM notification_digest_items ORDER BY event_id")).rows;
    const {cleanupCaptureBatch}=await api();
    await expect(cleanupCaptureBatch({db,now})).resolves.toEqual({changes:1,itemTimes:2,complete:false,
      failures:[{kind:"itemTime",searchId:ids.search,userId:ids.buyer,source:"search_changes",eventId:id(2)}]});
    expect((await client.query("SELECT event_id FROM notification_digest_items WHERE occurred_at IS NOT NULL ORDER BY event_id")).rows).toEqual([{event_id:id(2)}]);
    expect((await client.query("SELECT event_id,outcome,attempted_at FROM notification_digest_items ORDER BY event_id")).rows).toEqual(before);
    await client.query("INSERT INTO notification_digest_items(search_id,user_id,source,event_id,opportunity_id,envelope_id,occurred_at,outcome,attempted_at) SELECT search_id,user_id,'plan_events',event_id,opportunity_id,envelope_id,occurred_at,outcome,attempted_at FROM notification_digest_items WHERE event_id=$1",[id(2)]);
    expect(await cleanupCaptureBatch({db,now,excludeFailures:[{kind:"itemTime",searchId:ids.search,userId:ids.buyer,source:"search_changes",eventId:id(2)}]}))
      .toEqual({changes:0,itemTimes:1,complete:false});
    expect((await client.query("SELECT source FROM notification_digest_items WHERE occurred_at IS NOT NULL")).rows).toEqual([{source:"search_changes"}]);
    await client.exec("DROP TRIGGER refuse_item_cleanup ON notification_digest_items");
    expect(await cleanupCaptureBatch({db,now})).toEqual({changes:0,itemTimes:1,complete:true});
  });
  it("excludes poison keys for the current run so later pages advance without retrying the failed row in a loop",async()=>{
    await journal(5);await poisonJournal(id(1));const {cleanupCaptureBatch}=await api();
    const failures:CaptureCleanupFailure[]=[];
    for(let page=0;page<6;page++) {
      const batch=await cleanupCaptureBatch({db,now,limit:1,excludeFailures:failures});
      failures.push(...batch.failures??[]);
      expect(batch.changes).toBeLessThanOrEqual(1);expect(batch.itemTimes).toBeLessThanOrEqual(1);
      if(!batch.changes&&!batch.itemTimes&&!batch.failures?.length) break;
    }
    expect(failures).toEqual([{kind:"change",id:id(1)}]);
    expect(mutations.filter(m=>m.params.includes(id(1)))).toHaveLength(1);
    expect((await client.query("SELECT id FROM search_changes")).rows).toEqual([{id:id(1)}]);
    // The next invocation deliberately starts without the run-local exclusions.
    await client.exec("DROP TRIGGER refuse_journal_cleanup ON search_changes");
    expect(await cleanupCaptureBatch({db,now,limit:1})).toEqual({changes:1,itemTimes:0,complete:true});
  });
  it("does not roll back prior successes when a later row fails and the remaining budget expires",async()=>{
    await journal();await poisonJournal();let continuing=true;
    budget=()=>continuing;afterMutation=params=>{if(params.includes(id(2))) continuing=false;};
    const {cleanupCaptureBatch}=await api();
    await expect(cleanupCaptureBatch({db,now,continueScan:budget})).resolves.toEqual({changes:1,itemTimes:0,complete:false,failures:[{kind:"change",id:id(2)}]});
    expect((await client.query("SELECT id FROM search_changes ORDER BY id")).rows).toEqual([{id:id(2)},{id:id(3)}]);
  });
  it("the real worker passes a poisoned first row, drains later pages once and retries only in a fresh invocation",async()=>{
    // Pin PGlite's SQL clock too: capture uses it for leases, fences and cutoff.
    expect((await client.query<{now:Date}>("SELECT clock_timestamp() AS now")).rows[0].now).toEqual(now);
    await journal(105);await poisonJournal(id(1));setTestDb(db);
    vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("VERCEL_PROJECT_ID","prj_retention_isolation");
    vi.stubEnv("BETTER_AUTH_URL","https://realti.example");vi.stubEnv("NOTIFY_SEND_ENABLED","false");
    for(const key of ["MAIL_HASH_KEY","MAIL_UNSUBSCRIBE_KEY","AUTH_RESEND_KEY","NOTIFY_POSTAL_ADDRESS"]) vi.stubEnv(key,undefined);
    await client.query("INSERT INTO notification_runtime(id,sender_origin,project_id,capture_protocol,capture_generation,capture_started_at,generation) VALUES(1,'https://realti.example','prj_retention_isolation',1,1,clock_timestamp(),1)");
    const retention=await api();const real=retention.cleanupCaptureBatch;let batches=0;
    const page=vi.spyOn(retention,"cleanupCaptureBatch").mockImplementation(async options=>{
      if(++batches>4) throw new Error("same_run_poison_loop");
      return real(options);
    });
    const streams=captureLogStreams();
    try {
      const {runNotificationCapture}=await import("../../lib/notifications/capture-worker");
      const result=await runNotificationCapture({elapsed:()=>0});
      expect(result.code).toBe("deferred");expect(batches).toBeGreaterThan(1);
      expect((await client.query("SELECT id FROM search_changes")).rows).toEqual([{id:id(1)}]);
      expect(mutations.filter(m=>m.params.includes(id(1)))).toHaveLength(1);
      const serialized=JSON.stringify(result)+streams.lines().join("\n");
      for(const value of ["PRIVATE-RETENTION-CANARY","secret@example.invalid",ids.buyer,ids.search,id(1),"failures"])
        expect(serialized).not.toContain(value);
      expect((await client.query("SELECT run_started_at,last_success_at,cursor,batch_on,lease_token FROM notification_runtime")).rows)
        .toEqual([{run_started_at:null,last_success_at:null,cursor:null,batch_on:null,lease_token:null}]);
      await client.exec("DROP TRIGGER refuse_journal_cleanup ON search_changes");batches=0;
      expect((await runNotificationCapture({elapsed:()=>0})).code).toBe("ok");
      expect((await client.query("SELECT id FROM search_changes")).rows).toEqual([]);
    } finally {page.mockRestore();streams.restore();}
  });

});
