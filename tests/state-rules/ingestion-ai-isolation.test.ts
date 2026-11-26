import {afterAll,beforeEach,describe,expect,it,vi} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {drizzle} from "drizzle-orm/pglite";
import * as schema from "../../lib/db/schema";
import {setTestDb,type AppDatabase} from "../../lib/db/client";
import {resetStorage} from "./storage-fixtures";
import {setTestRequestHeaders} from "../helpers/request-headers";
const fixtures=vi.hoisted(()=>({query:vi.fn()}));
vi.mock("../../lib/auth",()=>({getSession:async()=>({user:{id:"owner",email:"owner@example.invalid"}})}));
vi.mock("pg",()=>({Client:class {async connect(){} async end(){} query(sql:string,params?:unknown[]){return fixtures.query(sql,params);}}}));
import {settleIngestion,settleReservation} from "../../lib/state-rules/jobs";
import {rulesOverview,settlePublicReservation} from "../../lib/state-rules/admin";
let db:PGlite;
async function job(type:string){const id=crypto.randomUUID();await db.query("INSERT INTO rule_jobs(id,job_type,idempotency_key,state,error_code) VALUES ($1,$2,$3,'uncertain','timeout')",[id,type,crypto.randomUUID()]);await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,reserved_cost_micros) VALUES ($1,$2,'monthly','2026-11',0,176836)",[id,type==='ingest'?'firecrawl':'rule_ai']);return id;}
async function rows(id:string){return (await db.query("SELECT row_to_json(j) AS job,row_to_json(u) AS usage FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.id=$1",[id])).rows;}
describe("docs/specs/state-rules.md · RLT-38 credit settlement cannot release AI reservations",()=>{
 beforeEach(async()=>{db=await resetStorage(db);setTestDb(drizzle(db,{schema}) as unknown as AppDatabase);fixtures.query.mockImplementation((sql,params)=>db.query(sql,params));vi.stubEnv('RULES_ADMIN_EMAIL','owner@example.invalid');vi.stubEnv('BETTER_AUTH_URL','http://localhost:3341');setTestRequestHeaders(new Headers({origin:'http://localhost:3341'}));});
 afterAll(async()=>{setTestDb(null);vi.unstubAllEnvs();await db?.close();});
 it.each(['rule_ai_check','rule_ai_draft'])("rejects %s in the owner credit command without changing any row",async type=>{const id=await job(type);const before=await rows(id);await expect(settlePublicReservation({jobId:id,credits:0})).rejects.toThrow('reservation_not_uncertain');expect(await rows(id)).toEqual(before);});
 it.each(['settleReservation','settleIngestion'])("rejects AI IDs at the %s low-level boundary without changing billing",async operation=>{const id=await job('rule_ai_check');const before=await rows(id);await expect(operation==='settleReservation'?settleReservation(db,id,0,new Date()):settleIngestion(db,id,0,'failed','billing_settled',new Date())).rejects.toThrow('reservation_not_uncertain');expect(await rows(id)).toEqual(before);});
 it("lists only ingestion jobs and their credit reservations",async()=>{const ai=await job('rule_ai_check');const ingest=await job('ingest');const view=await rulesOverview();expect(view.jobs.map(j=>j.id)).toEqual([ingest]);expect(view.reservations.map(r=>r.jobId)).toEqual([ingest]);expect(JSON.stringify(view.jobs)).not.toContain(ai);});
 it("still permits explicit zero-credit settlement for ingestion",async()=>{const id=await job('ingest');await settlePublicReservation({jobId:id,credits:0});expect((await db.query("SELECT actual_credits,actual_cost_micros,settled_at IS NOT NULL AS settled FROM rule_usage WHERE job_id=$1",[id])).rows).toEqual([{actual_credits:0,actual_cost_micros:null,settled:true}]);});
});
