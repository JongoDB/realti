import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../../lib/db/schema";
import { actorId, resetStorage } from "./storage-fixtures";
import { rulesOverview } from "../../lib/state-rules/admin";
import AdminPage from "../../app/admin/state-rules/page";
import { ingestSource } from "../../lib/state-rules/sources";
import { elements } from "../helpers/html";

const mocks=vi.hoisted(()=>({db:vi.fn(),session:vi.fn()}));
vi.mock("../../lib/db/client",()=>({getDb:mocks.db}));
vi.mock("../../lib/auth",()=>({getSession:mocks.session}));
vi.mock("../../lib/state-rules/review-admin",()=>({rulesReviewOverview:async()=>({}),rulesReviewItem:vi.fn(),rulesReviewRule:vi.fn(),rulesReviewSource:vi.fn()}));
vi.mock("../../app/admin/state-rules/review-panel",()=>({RuleReviewPanel:()=>null}));
vi.mock("../../components/realti/site-header",()=>({SiteHeader:()=>null}));
vi.mock("../../app/admin/state-rules/source-forms",()=>({RegisterSourceForm:()=>null,IngestSourceForm:()=>null,SettleReservationForm:()=>null}));

const createdAt=new Date("2026-11-26T12:00:00Z"),failedAt=new Date("2026-11-26T12:00:05Z");
describe("docs/specs/state-rules.md — dated owner provider status",()=>{
  let db:PGlite;
  beforeEach(async()=>{
    db=await resetStorage();mocks.db.mockReturnValue(drizzle(db,{schema}));
    mocks.session.mockResolvedValue({user:{id:actorId,email:"owner@example.invalid",name:"Owner"}});
    vi.stubEnv("RULES_ADMIN_EMAIL","owner@example.invalid");vi.stubEnv("RULES_LIVE_ENABLED","false");
    await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,interval_days,next_due_at)
      VALUES ('provider-status','https://example.gov/','Public fixture','public_government','Public permission','example.gov','/',30,'2026-12-26T12:00:00Z')`);
  });
  afterEach(async()=>{vi.unstubAllEnvs();await db?.close();});

  it.each(["provider_account_unavailable","provider_service_unavailable","provider_http_429"])("dates %s even when no source is due, until actual ingestion succeeds",async code=>{
    const id=crypto.randomUUID();
    await db.query("INSERT INTO rule_jobs(id,source_id,job_type,idempotency_key,state,error_code,created_at,finished_at) VALUES ($1,'provider-status','ingest',$5,'postponed',$2,$3,$4)",[id,code,createdAt,failedAt,crypto.randomUUID()]);
    await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_credits,actual_credits,settled_at) VALUES ($1,'firecrawl','monthly','2026-11',0,0,$2)",[id,failedAt]);
    const view=await rulesOverview();
    expect(view.jobs).toHaveLength(0);
    expect(view.providerUnavailable).toBe(true);
    expect(view.providerUnavailableAt).toEqual(failedAt);
    const html=renderToStaticMarkup(await AdminPage());
    const status=elements(html,"p").find(item=>item.attrs.role==="status");
    expect(status?.text).toContain("as of 2026-11-26 12:00:05 UTC");
    expect(elements(status!.html,"time")[0].attrs.dateTime).toBe("2026-11-26T12:00:05.000Z");
    // Rendering status must not perform an ingestion or add a paid attempt.
    expect((await db.query("SELECT id FROM rule_jobs")).rows).toEqual([{id}]);

    await db.query("INSERT INTO rule_jobs(source_id,job_type,idempotency_key,state,error_code,created_at) VALUES ('provider-status','ingest',$1,'postponed','rate_limit',$2)",[crypto.randomUUID(),new Date(+failedAt+1000)]);
    expect(await rulesOverview()).toMatchObject({providerUnavailable:true,providerUnavailableAt:failedAt});
    const recoveredAt=new Date(+failedAt+2000);
    expect(await ingestSource(db,"provider-status",{env:{},now:recoveredAt,idempotencyKey:crypto.randomUUID(),
      preflight:async source=>({finalUrl:source.canonicalUrl,kind:"html",crawlDelayMs:0,robotsDecision:"allowed"}),
      ingestor:{kind:"memory",async fetch(source){return {ok:true,evidence:{text:"Public source evidence from a successful manual recovery check.",finalUrl:source.canonicalUrl,retrievedAt:recoveredAt.toISOString(),providerVersion:"fixture",parserVersion:"fixture",statusCode:200,contentType:"text/html",numPages:null,totalPages:null,pages:[],credits:1}};}}
    })).toMatchObject({status:"success"});
    expect((await db.query("SELECT state FROM rule_jobs WHERE error_code IS NULL")).rows).toEqual([{state:"succeeded"}]);
    expect(await rulesOverview()).toMatchObject({providerUnavailable:false,providerUnavailableAt:null});
    expect(elements(renderToStaticMarkup(await AdminPage()),"p").filter(item=>item.attrs.role==="status")).toHaveLength(0);
  });

  it("uses creation time for an unfinished failure and returns no timestamp without a failure",async()=>{
    expect(await rulesOverview()).toMatchObject({providerUnavailable:false,providerUnavailableAt:null});
    await db.query("INSERT INTO rule_jobs(source_id,job_type,idempotency_key,state,error_code,created_at) VALUES ('provider-status','ingest',$1,'postponed','provider_service_unavailable',$2)",[crypto.randomUUID(),createdAt]);
    expect(await rulesOverview()).toMatchObject({providerUnavailable:true,providerUnavailableAt:createdAt});
  });
});
