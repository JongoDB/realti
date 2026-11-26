import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { seed } from "../deals/fixtures";

const api=()=>import("../../lib/notifications/capture-retention");
const now=new Date("2026-11-26T12:00:00Z");
describe("docs/specs/notifications.md — RLT-56 I2 capture retention without mail",()=>{
  let client:PGlite;let db:AppDatabase;let ids:Awaited<ReturnType<typeof seed>>;let queries:string[];let stopAfterDelete=false;let allowed=true;
  beforeEach(async()=>{
    client=await createTestDatabase();ids=await seed(client);queries=[];stopAfterDelete=false;allowed=true;
    db=drizzle(client,{schema,logger:{logQuery(query){queries.push(query);if(stopAfterDelete&&/^delete from "search_changes"/i.test(query)) allowed=false;}}}) as unknown as AppDatabase;
    for(const key of ["MAIL_HASH_KEY","MAIL_UNSUBSCRIBE_KEY","AUTH_RESEND_KEY","NOTIFY_POSTAL_ADDRESS"]) vi.stubEnv(key,undefined);
    vi.stubEnv("NOTIFY_SEND_ENABLED","false");
  });
  afterEach(async()=>{vi.unstubAllEnvs();await client?.close();});
  async function changes(count:number,at="2026-10-01T12:00:00Z") {
    await client.query("INSERT INTO search_changes(search_id,kind,origin_id,home_id,capture_generation,occurred_at) SELECT $1,'home.updated',gen_random_uuid(),$2,1,$3::timestamptz FROM generate_series(1,$4::int)",[ids.search,ids.home,at,count]);
  }
  async function items(count:number) {
    const envelope=crypto.randomUUID();const opportunity=crypto.randomUUID();
    await client.query("INSERT INTO notification_deliveries(id,search_id,user_id,batch_on,expires_at) VALUES($1,$2,$3,'2026-11-23','2026-11-24T00:00Z')",[envelope,ids.search,ids.buyer]);
    await client.query("INSERT INTO notification_opportunities(id,search_id,user_id,kind,window_start,window_end,reporting_from,expires_at,fingerprint) VALUES($1,$2,$3,'digest','2026-11-16T11:45Z','2026-11-23T11:45Z','2026-11-16T11:45Z','2026-11-30T11:45Z','fixture')",[opportunity,ids.search,ids.buyer]);
    await client.query("INSERT INTO notification_digest_items(search_id,user_id,source,event_id,opportunity_id,envelope_id,occurred_at,outcome,attempted_at) SELECT $1,$2,'search_changes',gen_random_uuid(),$3,$4,'2026-10-01T12:00Z','unknown','2026-11-23T12:00Z' FROM generate_series(1,$5::int)",[ids.search,ids.buyer,opportunity,envelope,count]);
  }
  async function counts() {
    return (await client.query("SELECT (SELECT count(*)::int FROM search_changes) AS changes,(SELECT count(*)::int FROM notification_digest_items WHERE occurred_at IS NOT NULL) AS times")).rows[0];
  }
  it("removes expired journal and clears expired item times without keys, sending, capture activation or mail-state writes",async()=>{
    await changes(3);await changes(1,"2026-10-26T11:45:00Z");await items(2);
    await client.query("INSERT INTO notification_warning_observations(step_id,warning_kind,present,evidence_revision,capture_generation,first_observed_at,observed_at) VALUES($1,'retired',false,repeat('a',64),1,now(),now())",[ids.open]);
    const keys=(await client.query("SELECT event_id,outcome,attempted_at FROM notification_digest_items ORDER BY event_id")).rows;
    const {cleanupCaptureBatch}=await api();
    expect(await cleanupCaptureBatch({db,now})).toEqual({changes:3,itemTimes:2,complete:true});
    expect(await counts()).toEqual({changes:1,times:0});
    expect((await client.query("SELECT event_id,outcome,attempted_at FROM notification_digest_items ORDER BY event_id")).rows).toEqual(keys);
    expect((await client.query("SELECT step_id FROM notification_warning_observations")).rows).toHaveLength(1);
    expect(queries.join("\n")).not.toMatch(/notification_runtime|mail_attempts|mail_suppressions|mail_webhook_receipts/);
  });
  it("drains a large backlog in bounded pages across budgeted runs",async()=>{
    await changes(261);await items(261);const {cleanupCaptureBatch}=await api();
    const totals=[];
    for(let run=0;run<3;run++) {
      let pages=0;let changesRemoved=0;let timesCleared=0;let complete=false;
      while(pages<2&&!complete) {
        const result=await cleanupCaptureBatch({db,now,limit:50,continueScan:()=>pages<2});
        expect(result.changes).toBeLessThanOrEqual(50);expect(result.itemTimes).toBeLessThanOrEqual(50);
        changesRemoved+=result.changes;timesCleared+=result.itemTimes;complete=result.complete;pages++;
      }
      totals.push({changes:changesRemoved,itemTimes:timesCleared,complete});
    }
    expect(totals).toEqual([{changes:100,itemTimes:100,complete:false},{changes:100,itemTimes:100,complete:false},{changes:61,itemTimes:61,complete:true}]);
    expect(await counts()).toEqual({changes:0,times:0});
  });
  it("checks budget before any SQL and preserves committed partial work when its budget ends between categories",async()=>{
    await changes(3);await items(2);const {cleanupCaptureBatch}=await api();queries=[];
    expect(await cleanupCaptureBatch({db,now,continueScan:()=>false})).toEqual({changes:0,itemTimes:0,complete:false});expect(queries).toEqual([]);
    stopAfterDelete=true;
    expect(await cleanupCaptureBatch({db,now,continueScan:()=>allowed})).toEqual({changes:3,itemTimes:0,complete:false});
    expect(await counts()).toEqual({changes:0,times:2});
    stopAfterDelete=false;
    expect(await cleanupCaptureBatch({db,now})).toEqual({changes:0,itemTimes:2,complete:true});
  });
  it("keeps the preceding Monday window current until 11:45 and expires it exactly at that boundary",async()=>{
    await changes(1,"2026-10-19T11:45:00Z");await changes(1,"2026-10-19T11:44:59.999Z");
    const {cleanupCaptureBatch}=await api();
    expect(await cleanupCaptureBatch({db,now:new Date("2026-11-23T11:44:59.999Z")})).toMatchObject({changes:1,complete:true});
    expect(await counts()).toEqual({changes:1,times:0});
    expect(await cleanupCaptureBatch({db,now:new Date("2026-11-23T11:45:00Z")})).toMatchObject({changes:1,complete:true});
  });
});
