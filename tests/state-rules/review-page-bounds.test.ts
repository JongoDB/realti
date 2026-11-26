import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../../lib/db/schema";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { ruleReviewOverview } from "../../lib/state-rules/review-queue";
import { rulesOverview } from "../../lib/state-rules/admin";
import AdminPage from "../../app/admin/state-rules/page";
import { buttonNames, links, textContent } from "../helpers/html";
import { rulesCopy } from "../../lib/copy/state-rules";
import { rulePdfMaxPages } from "../../lib/limits";
const mocks=vi.hoisted(()=>({getDb:vi.fn(),session:vi.fn(),overview:vi.fn()}));
vi.mock("../../lib/db/client",()=>({getDb:mocks.getDb}));
vi.mock("../../lib/auth",()=>({getSession:mocks.session}));
vi.mock("../../lib/state-rules/review-admin",()=>({rulesReviewOverview:mocks.overview,rulesReviewItem:vi.fn(),rulesReviewRule:vi.fn(),rulesReviewSource:vi.fn()}));
vi.mock("../../components/realti/site-header",()=>({SiteHeader:()=>null}));
vi.mock("../../app/admin/state-rules/actions",()=>({ingestSourceAction:vi.fn(),registerSourceAction:vi.fn(),settleReservationAction:vi.fn()}));
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
const actor={userId:actorId,email:"owner@example.invalid"},env={RULES_ADMIN_EMAIL:actor.email};
const now=new Date("2026-11-26T12:00:00Z");

describe("docs/specs/state-rules.md — RLT-39 bounded real owner page",()=>{
  let db:PGlite;
  beforeEach(async()=>{
    db=await resetStorage();mocks.getDb.mockReturnValue(drizzle(db,{schema}));
    mocks.session.mockResolvedValue({user:{id:actorId,email:actor.email,name:"Owner"}});
    vi.stubEnv("RULES_ADMIN_EMAIL",actor.email);vi.stubEnv("RULES_LIVE_ENABLED","false");
    mocks.overview.mockImplementation(query=>ruleReviewOverview(db,actor,env,now,query));
    const pack=publicPack();
    await importStatePack({...pack,rules:Array.from({length:33},(_,n)=>({...pack.rules[0],ruleId:`TX.fixture.rule.${String(n).padStart(2,"0")}`}))},
      {apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});
    for(let n=0;n<32;n++)await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,max_pdf_pages,interval_days,next_due_at)
      VALUES ($1,$2,'Public fixture','public_government',$3,'example.gov','/',1,30,$4)`,[`fixture-source-${String(n).padStart(2,"0")}`,"https://example.gov/",`PERMISSION-DETAIL-CANARY ${"x".repeat(1900)}`,now]);
  });
  afterEach(async()=>{vi.unstubAllEnvs();await db?.close();});

  it("renders only 25 source and rule summaries with no default ingestion controls for 33 sources",async()=>{
    const overview=await ruleReviewOverview(db,actor,env,now);
    expect.soft(overview.rules).toHaveLength(25);
    expect.soft(overview.pagination).toMatchObject({rulesHasMore:true});
    const html=renderToStaticMarkup(await AdminPage());
    expect(Buffer.byteLength(html)).toBeLessThan(200_000);
    expect(buttonNames(html)).not.toContain(rulesCopy.ingest);
    expect(html).not.toContain("PERMISSION-DETAIL-CANARY");
    expect(links(html).filter(link=>new URL(link.href,"https://example.invalid").searchParams.has("sourceId")&&!new URL(link.href,"https://example.invalid").searchParams.has("hash"))).toHaveLength(25);
    expect(links(html).filter(link=>new URL(link.href,"https://example.invalid").searchParams.has("ruleId"))).toHaveLength(25);
    expect(html).toContain("sourcePage=2");expect(html).toContain("rulePage=2");
  });

  it("pages real metadata and keeps global registration demand while selecting an off-page source",async()=>{
    const first=await rulesOverview();
    expect(first.sources).toHaveLength(25);expect(first.selectedSource).toBeNull();
    const second=await rulesOverview({sourcePage:2,sourceId:"trec-forms"});
    expect(second.sources).toHaveLength(8);expect(second.selectedSource?.sourceId).toBe("trec-forms");
    expect(second.sourceDemand).toBe(first.sourceDemand);
    const expectedDemand=64+(second.selectedSource!.maxPdfPages??rulePdfMaxPages)+1;
    expect(first.sourceDemand).toBe(expectedDemand);
    const rulePage=await ruleReviewOverview(db,actor,env,now,{rulePage:2});
    expect(rulePage.rules).toHaveLength(8);
    const html=renderToStaticMarkup(await AdminPage({searchParams:Promise.resolve({sourceId:"trec-forms"})}));
    expect(buttonNames(html).filter(name=>name===rulesCopy.ingest)).toHaveLength(1);
    expect(textContent(html)).toContain(`${rulesCopy.afterRegistration}: ${expectedDemand+51}`);
  });
});
