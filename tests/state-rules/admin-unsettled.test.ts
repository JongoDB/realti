import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../../lib/db/schema";
import { actorId, resetStorage } from "./storage-fixtures";
import { rulesOverview } from "../../lib/state-rules/admin";
import AdminPage from "../../app/admin/state-rules/page";
import { ingestSource } from "../../lib/state-rules/sources";
import { buttonNames,elements } from "../helpers/html";
const mocks=vi.hoisted(()=>({db:vi.fn(),session:vi.fn()}));
vi.mock("../../lib/db/client",()=>({getDb:mocks.db}));
vi.mock("../../lib/auth",()=>({getSession:mocks.session}));
vi.mock("../../lib/state-rules/review-admin",()=>({rulesReviewOverview:async()=>({}),rulesReviewItem:vi.fn(),rulesReviewRule:vi.fn(),rulesReviewSource:vi.fn()}));
vi.mock("../../app/admin/state-rules/review-panel",()=>({RuleReviewPanel:()=>null}));
vi.mock("../../components/realti/site-header",()=>({SiteHeader:()=>null}));
vi.mock("../../app/admin/state-rules/source-forms",async original=>({...await original<typeof import("../../app/admin/state-rules/source-forms")>(),RegisterSourceForm:()=>null,IngestSourceForm:()=>null}));
vi.mock("../../app/admin/state-rules/actions",()=>({registerSourceAction:vi.fn(),ingestSourceAction:vi.fn(),settleReservationAction:vi.fn()}));
const now=new Date("2026-11-26T12:00:00Z");

describe("docs/specs/state-rules.md — review 2 global ingestion recovery",()=>{
  let db:PGlite;
  beforeEach(async()=>{
    db=await resetStorage();mocks.db.mockReturnValue(drizzle(db,{schema}));
    mocks.session.mockResolvedValue({user:{id:actorId,email:"owner@example.invalid",name:"Owner"}});
    vi.stubEnv("RULES_ADMIN_EMAIL","owner@example.invalid");vi.stubEnv("RULES_LIVE_ENABLED","false");
    for(let n=0;n<30;n++)await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,interval_days,next_due_at)
      VALUES ($1,'https://example.gov/','Public fixture','public_government','Public permission','example.gov','/',30,$2)`,[`source-${String(n).padStart(2,"0")}`,new Date(+now-90*86400000)]);
  });
  afterEach(async()=>{vi.unstubAllEnvs();await db?.close();});
  async function job(n:number,sourceId:string|null,type="ingest",settled=false){
    const id=crypto.randomUUID(),createdAt=new Date(+now+n*1000);
    await db.query("INSERT INTO rule_jobs(id,source_id,job_type,idempotency_key,state,created_at) VALUES ($1,$2,$3,$4,'uncertain',$5)",[id,sourceId,type,id,createdAt]);
    await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,settled_at) VALUES ($1,$2,'monthly','2026-11',7,$3)",[id,type==="ingest"?"firecrawl":"rule_ai",settled?now:null]);
    return id;
  }
  it("lists the newest 25 unsettled ingestion records globally and excludes settled and AI billing",async()=>{
    const ids=[];for(let n=0;n<28;n++)ids.push(await job(n,`source-${String(n).padStart(2,"0")}`));
    const ai=await job(40,"source-29","rule_ai_check"),settled=await job(41,"source-29","ingest",true);
    const view=await rulesOverview();
    expect(view.jobs.map(value=>value.id)).toEqual(ids.slice(-25).reverse());
    expect(new Set(view.reservations.map(value=>value.jobId))).toEqual(new Set(ids.slice(-25)));
    expect(view.reservations.every(value=>value.provider==="firecrawl"&&value.settledAt===null)).toBe(true);
    expect(JSON.stringify(view.jobs)).not.toContain(ai);expect(JSON.stringify(view.jobs)).not.toContain(settled);
    const selected=await rulesOverview({sourceId:"source-00"});
    expect(selected.jobs.map(value=>value.id)).toEqual([ids[0]]);
  });
  it("marks an affected source even when its old reservation is outside the global 25",async()=>{
    const old=await job(0,"source-00");for(let n=1;n<28;n++)await job(n,`source-${String(n).padStart(2,"0")}`);
    await job(50,"source-29","rule_ai_check");
    const view=await rulesOverview({sourcePage:1});
    expect(view.jobs.map(value=>value.id)).not.toContain(old);
    expect(view.sources.find(value=>value.sourceId==="source-00")?.hasUnsettledReservation).toBe(true);
    const second=await rulesOverview({sourcePage:2,sourceId:"source-29"});
    expect(second.selectedSource?.hasUnsettledReservation).toBe(false);
    const html=renderToStaticMarkup(await AdminPage());
    expect(html).toContain("Unsettled ingestion reservations");expect(html).toContain("Unsettled credit reservation");
    await db.query("UPDATE rule_usage SET settled_at=$2 WHERE job_id=$1",[old,now]);
    expect((await rulesOverview()).sources.find(value=>value.sourceId==="source-00")?.hasUnsettledReservation).toBe(false);
  });
  it("keeps an old unsettled target actionable after 30 newer settled checks on the same source",async()=>{
    const old=await job(0,"source-00"),newer=[];
    for(let n=1;n<=30;n++){
      const id=crypto.randomUUID(),at=new Date(+now+n*1000);newer.push(id);
      await db.query("INSERT INTO rule_jobs(id,source_id,job_type,idempotency_key,state,created_at,finished_at) VALUES ($1,'source-00','ingest',$2,'succeeded',$3,$3)",[id,crypto.randomUUID(),at]);
      await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,actual_credits,settled_at) VALUES ($1,'firecrawl','monthly','2026-11',7,7,$2)",[id,at]);
    }
    expect((await rulesOverview()).jobs.map(value=>value.id)).toEqual([old]);
    const selected=await rulesOverview({sourceId:"source-00"});
    expect(selected.jobs).toHaveLength(30);
    expect(selected.jobs.map(value=>value.id)).toEqual([old,...newer.slice(-29).reverse()]);
    expect(selected.reservations.find(value=>value.jobId===old)?.settledAt).toBeNull();
    const html=renderToStaticMarkup(await AdminPage({searchParams:Promise.resolve({sourceId:"source-00"})}));
    const controls=elements(html,"form").filter(form=>form.html.includes(`name="jobId" value="${old}"`));
    expect(controls).toHaveLength(1);
    expect(buttonNames(controls[0].html)).toContain("Settle");
    expect(controls[0].html).toContain('name="credits"');
  });
  it("projects attention from a failed recrawl until a later success and keeps provider account health separate",async()=>{
    await db.query("INSERT INTO rule_jobs(source_id,job_type,idempotency_key,state,error_code,finished_at) VALUES ('source-00','rule_source_recrawl',$1,'failed','source_needs_attention',$2)",[crypto.randomUUID(),now]);
    expect((await rulesOverview()).sources.find(value=>value.sourceId==="source-00")?.needsAttention).toBe(true);
    expect((await rulesOverview()).jobs).toHaveLength(0);
    const html=renderToStaticMarkup(await AdminPage());expect(html).toContain("Needs attention");
    await db.query("UPDATE rule_sources SET last_success_at=$1 WHERE source_id='source-00'",[new Date(+now+1000)]);
    expect((await rulesOverview()).sources.find(value=>value.sourceId==="source-00")?.needsAttention).toBe(false);
  });
  it("shows provider account health after known-zero settlement until an actual later success",async()=>{
    const id=crypto.randomUUID();
    await db.query("INSERT INTO rule_jobs(id,source_id,job_type,idempotency_key,state,error_code,created_at) VALUES ($1,'source-00','ingest',$2,'postponed','provider_account_unavailable',$3)",[id,crypto.randomUUID(),now]);
    await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,actual_credits,settled_at) VALUES ($1,'firecrawl','monthly','2026-11',0,0,$2)",[id,now]);
    const view=await rulesOverview();expect(view.jobs).toHaveLength(0);expect(view.providerUnavailable).toBe(true);
    expect(renderToStaticMarkup(await AdminPage())).toContain("The ingestion provider is unavailable.");
    await db.query("INSERT INTO rule_jobs(source_id,job_type,idempotency_key,state,error_code,created_at) VALUES ('source-00','ingest',$1,'postponed','rate_limit',$2)",[crypto.randomUUID(),new Date(+now+1000)]);
    expect((await rulesOverview()).providerUnavailable).toBe(true);
    const recoveredAt=new Date(+now+2000);
    expect(await ingestSource(db,"source-00",{env:{},now:recoveredAt,idempotencyKey:crypto.randomUUID(),
      preflight:async source=>({finalUrl:source.canonicalUrl,kind:"html",crawlDelayMs:0,robotsDecision:"allowed"}),
      ingestor:{kind:"memory",async fetch(source){return {ok:true,evidence:{text:"Public recovery evidence for an owner source check.",finalUrl:source.canonicalUrl,retrievedAt:recoveredAt.toISOString(),providerVersion:"fixture",parserVersion:"fixture",statusCode:200,contentType:"text/html",numPages:null,totalPages:null,pages:[],credits:1}};}}
    })).toMatchObject({status:"success"});
    expect((await db.query("SELECT state FROM rule_jobs WHERE source_id='source-00' AND error_code IS NULL")).rows).toEqual([{state:"succeeded"}]);
    expect((await rulesOverview()).providerUnavailable).toBe(false);
  });
});
