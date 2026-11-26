import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../../lib/db/schema";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { ingestSource } from "../../lib/state-rules/sources";
import { hashText } from "../../lib/state-rules/model";
import { ruleReviewOverview } from "../../lib/state-rules/review-queue";
import { rulesOverview } from "../../lib/state-rules/admin";
import AdminPage from "../../app/admin/state-rules/page";
import { buttonNames,links } from "../helpers/html";
import { reviewCopy } from "../../lib/copy/state-rules";
const mocks=vi.hoisted(()=>({db:vi.fn(),session:vi.fn(),overview:vi.fn()}));
vi.mock("../../lib/db/client",()=>({getDb:mocks.db}));
vi.mock("../../lib/auth",()=>({getSession:mocks.session}));
vi.mock("../../lib/state-rules/review-admin",()=>({rulesReviewOverview:mocks.overview,rulesReviewItem:vi.fn(),rulesReviewRule:vi.fn(),rulesReviewSource:vi.fn()}));
vi.mock("../../components/realti/site-header",()=>({SiteHeader:()=>null}));
vi.mock("../../app/admin/state-rules/actions",()=>({ingestSourceAction:vi.fn(),registerSourceAction:vi.fn(),settleReservationAction:vi.fn()}));
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
const actor={userId:actorId,email:"owner@example.invalid"},env={RULES_ADMIN_EMAIL:actor.email};

describe("docs/specs/state-rules.md — RLT-39 overview transport growth",()=>{
  let db:PGlite;
  afterEach(async()=>{vi.unstubAllEnvs();await db?.close();});
  it("bounds real SSR plus reader data growth from one to ten transitions on the same ten old 500 KB sources",async()=>{
    db=await resetStorage();mocks.db.mockReturnValue(drizzle(db,{schema}));
    mocks.session.mockResolvedValue({user:{id:actorId,email:actor.email,name:"Owner"}});
    vi.stubEnv("RULES_ADMIN_EMAIL",actor.email);vi.stubEnv("RULES_LIVE_ENABLED","false");
    mocks.overview.mockImplementation(query=>ruleReviewOverview(db,actor,env,new Date(),query));
    const start=new Date(Date.now()-86400000),quote="Public evidence requires written notice.",canary="TRANSPORT_SNAPSHOT_CANARY";
    const oldText=`${quote}\n\nOld public context.\n\n${canary}`.padEnd(500000,".");
    const newText=`${quote}\n\nNew public context.\n\n${canary}`.padEnd(500001,".");
    const ids=Array.from({length:10},(_,n)=>`recrawl-unique-00000000-0000-4000-8000-${String(n).padStart(12,"0")}`);
    for(let n=0;n<10;n++){
      const pack=publicPack(),sourceId=ids[n];pack.release=n+1;
      pack.rules[0].ruleId=`TX.recrawl.unique.00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
      pack.sources[0].sourceId=sourceId;
      pack.sources[0].snapshots[0]={...pack.sources[0].snapshots[0],text:oldText,hash:hashText(oldText),pages:[]};
      pack.rules[0].citations=[{sourceId,snapshotHash:hashText(oldText),quote,locator:{section:"paragraphs 1-1",page:null}}];
      await importStatePack(pack,{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});
      await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$2,next_due_at=$3 WHERE source_id=$1",[sourceId,new Date(+start-60000),new Date(+start+30*86400000)]);
      // The old observations are seeded directly: no extra ingestion jobs can
      // hide activity growth or change the browser fixture's baseline.
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) VALUES ($1,$2,'success',$3,$3,'allowed')",[sourceId,hashText(oldText),new Date(+start-60000)]);
    }
    async function change(n:number){
      const now=new Date(+start+n*61000);
      expect(await ingestSource(db,ids[n],{env:{},now,idempotencyKey:crypto.randomUUID(),
        preflight:async source=>({finalUrl:source.canonicalUrl,kind:"html",crawlDelayMs:0,robotsDecision:"allowed"}),
        ingestor:{kind:"memory",async fetch(source){return {ok:true,evidence:{text:newText,finalUrl:source.canonicalUrl,retrievedAt:now.toISOString(),providerVersion:"fixture",parserVersion:"fixture",statusCode:200,contentType:"text/html",numPages:null,totalPages:null,pages:[],credits:1}};}}
      })).toMatchObject({status:"success"});
    }
    async function renderData(){
      const review=await ruleReviewOverview(db,actor,env),ingestion=await rulesOverview();
      const html=renderToStaticMarkup(await AdminPage());
      expect(Buffer.byteLength(JSON.stringify(review))).toBeLessThan(200000);expect(html).not.toContain(canary);
      // HTTP/Flight framing is covered independently by the browser growth test.
      const jobs=(await db.query<{n:number}>("SELECT count(*)::integer AS n FROM rule_jobs WHERE job_type='ingest'")).rows[0].n;
      return {review,ingestion,jobs,html,bytes:Buffer.byteLength(html)+Buffer.byteLength(JSON.stringify({review,ingestion}))};
    }
    await change(0);const before=await renderData();
    for(let n=1;n<10;n++)await change(n);
    const after=await renderData();
    expect(before.ingestion.sources).toHaveLength(10);expect(after.ingestion.sources).toHaveLength(10);
    expect(before.jobs).toBe(1);expect(after.jobs).toBe(10);
    expect(before.review.queue).toHaveLength(2);expect(after.review.queue).toHaveLength(20);
    expect(before.review.pagination?.hasMore).toBe(false);expect(after.review.pagination?.hasMore).toBe(false);
    const addedItems=after.review.queue.length-before.review.queue.length;
    expect(addedItems).toBe(18);
    expect((after.bytes-before.bytes)/addedItems).toBeLessThan(4000);
    expect(before.ingestion.jobs).toHaveLength(0);expect(after.ingestion.jobs).toHaveLength(0);
    expect(before.ingestion.snapshots).toHaveLength(0);expect(after.ingestion.snapshots).toHaveLength(0);
    expect(buttonNames(after.html)).not.toContain(reviewCopy.draft);
    expect(links(after.html)).toContainEqual({name:reviewCopy.draft,href:"/admin/state-rules?draft=1"});
    const selected=await rulesOverview({sourceId:ids[0]});
    expect(selected.jobs).toHaveLength(1);expect(selected.snapshots).toHaveLength(2);
    const draftHtml=renderToStaticMarkup(await AdminPage({searchParams:Promise.resolve({draft:"1"})}));
    expect(buttonNames(draftHtml)).toContain(reviewCopy.draft);
  });
});
