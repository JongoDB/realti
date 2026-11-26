import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {historicalDatabase} from "./storage-fixtures";
import {fixturePreflight,pdfResult,publicPdf} from "./source-fixtures";
import {ingestSource,registerSource,sourceById} from "../../lib/state-rules/sources";
import {MemorySourceIngestor} from "../../lib/state-rules/providers/memory";
import {settleReservation} from "../../lib/state-rules/jobs";
import type {RulesConnection} from "../../lib/state-rules/persistence";
import type {FetchResult} from "../../lib/state-rules/source-types";
let db:PGlite;
let now=new Date("2026-11-15T12:00:00Z");
const dated=(result:FetchResult,at=now):FetchResult => result.ok?{...result,evidence:{...result.evidence,retrievedAt:at.toISOString()}}:result;
const memory=(result:FetchResult=pdfResult,at=now)=>new MemorySourceIngestor(dated(result,at));
const options=(ingestor?:MemorySourceIngestor,at=now) => ({ingestor:ingestor??memory(pdfResult,at),now:at,env:{},preflight:fixturePreflight,idempotencyKey:crypto.randomUUID()});
async function fresh(){const source={...publicPdf,sourceId:crypto.randomUUID()};await registerSource(db,source);return source;}
describe("docs/specs/state-rules.md: independent review fixes",()=>{
 beforeAll(async()=>{db=await historicalDatabase();});afterAll(async()=>{await db?.close();});
 // Keep independent tests beyond the preceding test's latest 24h retry plus
 // the rolling minute, while preserving every within-test cooldown/lease boundary.
 beforeEach(()=>{now=new Date(now.getTime()+86400000+61000);});
 it("unknown billing retains credits for 24h, and owner settlement allows immediate retry",async()=>{
  const source=await fresh();const uncertain=memory({ok:false,code:"provider_unavailable",credits:null});
  const first=await ingestSource(db,source.sourceId,options(uncertain));
  const next=options();expect(await ingestSource(db,source.sourceId,next)).toMatchObject({status:"postponed",code:"billing_cooldown"});
  expect(next.ingestor.calls).toHaveLength(0);
  expect((await db.query<{settled_at:unknown}>("SELECT settled_at FROM rule_usage WHERE job_id=$1",[first.jobId])).rows[0].settled_at).toBeNull();
  await settleReservation(db,first.jobId!,0,now);
  expect((await db.query<{actual_credits:number;settled_at:Date}>("SELECT actual_credits,settled_at FROM rule_usage WHERE job_id=$1",[first.jobId])).rows[0]).toMatchObject({actual_credits:0,settled_at:now});
  await expect(settleReservation(db,first.jobId!,1,now)).rejects.toThrow("reservation_not_uncertain");
  expect(await ingestSource(db,source.sourceId,options())).toMatchObject({status:"success"});
 });
 it("an uncertain source can retry after 24h while its old reservation remains counted",async()=>{
  const source=await fresh();const first=await ingestSource(db,source.sourceId,options(memory({ok:false,code:"provider_unavailable",credits:null})));
  expect(await ingestSource(db,source.sourceId,options(undefined,new Date(now.getTime()+86400001)))).toMatchObject({status:"success"});
  expect((await db.query<{settled_at:unknown}>("SELECT settled_at FROM rule_usage WHERE job_id=$1",[first.jobId])).rows[0].settled_at).toBeNull();
 });
 it("an expired lease is failed as uncertain and is reclaimable after cooldown",async()=>{
  const source=await fresh();const old=new Date(now.getTime()-2*86400000);
  const {rows}=await db.query<{id:string}>("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,lease_until,created_at) VALUES ('ingest',$1,$2,'leased',$3,$3) RETURNING id",[crypto.randomUUID(),source.sourceId,old]);
  await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,reserved_at) VALUES ($1,'firecrawl','monthly','2026-11',51,$2)",[rows[0].id,old]);
  expect(await ingestSource(db,source.sourceId,options())).toMatchObject({status:"success"});
  expect((await db.query<{state:string}>("SELECT state FROM rule_jobs WHERE id=$1",[rows[0].id])).rows[0].state).toBe("failed");
 });
 it("records billed credits and a failed job even when committing the evidence fails",async()=>{
  const source=await fresh();
  const failing:RulesConnection={query:async<T>(sql:string,params?:unknown[])=>{if(sql.includes("INSERT INTO rule_source_snapshots")) throw new Error("simulated commit failure");return {rows:(await db.query(sql,params)).rows as T[]};}};
  const result=await ingestSource(failing,source.sourceId,options());expect(result.status).toBe("failure");
  expect((await db.query<{actual_credits:number;settled_at:unknown}>("SELECT * FROM rule_usage WHERE job_id=$1",[result.jobId])).rows[0]).toMatchObject({actual_credits:2});
  expect((await db.query<{state:string}>("SELECT state FROM rule_jobs WHERE id=$1",[result.jobId])).rows[0].state).toBe("failed");
 });
 it("builds canonical text and exact page offsets from physical page output",async()=>{
  const source=await fresh();if(!pdfResult.ok)throw new Error("fixture");
  const evidence={...pdfResult.evidence,text:"Provider assembled text can differ.",numPages:2,totalPages:2,pages:[{pageNumber:2,markdown:"Second\r\n"},{pageNumber:1,markdown:"Cafe\u0301"}]};
  const result=await ingestSource(db,source.sourceId,options(memory({ok:true,evidence})));
  expect(result.status).toBe("success");
  expect((await db.query("SELECT normalized_text,page_map,normalization_version FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows[0]).toEqual({normalized_text:"Café\n\nSecond\n",page_map:[{page:1,start:0,end:4},{page:2,start:6,end:13}],normalization_version:2});
 });
 it("a postponed robots check changes neither health nor evidence and is not a failed observation",async()=>{
  const source=await fresh();await ingestSource(db,source.sourceId,options());
  const {IngestionError}=await import("../../lib/state-rules/source-types");
  const result=await ingestSource(db,source.sourceId,{...options(),preflight:async()=>{throw new IngestionError("robots_unavailable","unavailable");}});
  expect(result.status).toBe("postponed");expect((await db.query<{health:string}>("SELECT health FROM rule_sources WHERE source_id=$1",[source.sourceId])).rows[0].health).toBe("healthy");
  expect((await db.query("SELECT * FROM rule_source_observations WHERE source_id=$1 AND status='failure'",[source.sourceId])).rows).toHaveLength(0);
 });
 it.each(["unknown","members_only"])("denies persisted %s rights at fetch before real preflight",async(rights)=>{
  const source={...publicPdf,sourceId:crypto.randomUUID()};await db.query("INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path) VALUES ($1,$2,$3,$4,$5,$6,$7)",[source.sourceId,source.canonicalUrl,source.publisher,rights,source.permissionNotes,source.allowedHost,source.allowedPath]);
  await expect(sourceById(db,source.sourceId)).rejects.toThrow("rights_denied");
  const {createPreflight}=await import("../../lib/state-rules/source-preflight");const request=vi.fn();const ingestor=memory(pdfResult);
  await expect(ingestSource(db,source.sourceId,{...options(ingestor),preflight:createPreflight(request)})).rejects.toThrow("rights_denied");expect(request).not.toHaveBeenCalled();expect(ingestor.calls).toHaveLength(0);
 });
 it("falls back to document text and unknown pages when physical pages have gaps",async()=>{
  const source=await fresh();if(!pdfResult.ok)throw new Error("fixture");
  const result=await ingestSource(db,source.sourceId,options(memory({ok:true,evidence:{...pdfResult.evidence,text:"Complete document text.",numPages:5,totalPages:5,pages:[1,2,4,5].map(pageNumber=>({pageNumber,markdown:`Physical page ${pageNumber}.`}))}})));
  expect(result.status).toBe("success");expect((await db.query("SELECT normalized_text,page_map,normalization_version FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows[0]).toEqual({normalized_text:"Complete document text.",page_map:[],normalization_version:1});
 });
 it("settling an expired leased job marks it failed and records its dashboard credits",async()=>{
  const source=await fresh();const expired=new Date(now.getTime()-1000);
  const {rows}=await db.query<{id:string}>("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,lease_until) VALUES ('ingest',$1,$2,'leased',$3) RETURNING id",[crypto.randomUUID(),source.sourceId,expired]);
  await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits) VALUES ($1,'firecrawl','monthly','2026-11',51)",[rows[0].id]);
  await settleReservation(db,rows[0].id,2,now);
  expect((await db.query("SELECT state,error_code FROM rule_jobs WHERE id=$1",[rows[0].id])).rows[0]).toEqual({state:"failed",error_code:"lease_expired"});
  expect((await db.query<{actual_credits:number}>("SELECT actual_credits FROM rule_usage WHERE job_id=$1",[rows[0].id])).rows[0].actual_credits).toBe(2);
 });
 it("host limiter lock contention postpones without changing source health",async()=>{
  const source=await fresh();await ingestSource(db,source.sourceId,options());let locks=0;
  const contended:RulesConnection={query:async<T>(sql:string,params?:unknown[])=>{if(sql.includes("pg_advisory_xact_lock(104,37)")&&++locks===2)throw Object.assign(new Error("lock timeout"),{code:"55P03"});return {rows:(await db.query(sql,params)).rows as T[]};}};
  expect(await ingestSource(contended,source.sourceId,options())).toMatchObject({status:"postponed",code:"ingestion_busy"});
  expect((await db.query<{health:string}>("SELECT health FROM rule_sources WHERE source_id=$1",[source.sourceId])).rows[0].health).toBe("healthy");
 });

 it("rejects a stale attempt CAS without storing paid evidence under another attempt",async()=>{
  const source=await fresh();const ingestor={kind:"memory" as const,fetch:async()=>{await db.query("UPDATE rule_jobs SET attempts=2 WHERE source_id=$1",[source.sourceId]);return dated(pdfResult);}};
  const result=await ingestSource(db,source.sourceId,{...options(),ingestor});expect(result.status).toBe("failure");
  expect((await db.query("SELECT * FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows).toHaveLength(0);
  expect((await db.query<{actual_credits:number}>("SELECT actual_credits FROM rule_usage WHERE job_id=$1",[result.jobId])).rows[0].actual_credits).toBe(2);
 });

});
