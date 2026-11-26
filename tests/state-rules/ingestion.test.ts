import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { historicalDatabase } from "./storage-fixtures";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import { MemorySourceIngestor } from "../../lib/state-rules/providers/memory";
import type { FetchEvidence, SourceIngestor } from "../../lib/state-rules/source-types";
import { IngestionError } from "../../lib/state-rules/source-types";
import { fixturePreflight, publicPdf, pdfResult } from "./source-fixtures";

let db: PGlite;
describe("docs/specs/state-rules.md: public source ingestion", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-12T12:00:00Z"));
    db = await historicalDatabase();
  });
  afterAll(async () => {
    try { await db?.close(); } finally { vi.useRealTimers(); }
  });
  it("state-rules.md: a public PDF becomes dated hashed evidence without live keys", async () => {
    await registerSource(db, publicPdf);
    const result = await ingestSource(db, publicPdf.sourceId, {
      ingestor: new MemorySourceIngestor(pdfResult), preflight: fixturePreflight,
      now: new Date("2026-11-12T12:00:00Z"), env: {}, idempotencyKey: "first-pdf",
    });
    expect(result.status).toBe("success");
    const { rows } = await db.query<{ normalized_text: string; hash: string; fetched_at: Date; normalization_version: number; page_map: unknown[] }>("SELECT * FROM rule_source_snapshots");
    expect(rows).toHaveLength(1);
    expect(rows[0].normalized_text).toBe("# Public example\nCafé notice.\n");
    expect(rows[0].hash).toBe("f07cc6ba7f5908c797ed835b0e7c07cdfeafed5264029854e1004b5edf448346");
    expect(new Date(rows[0].fetched_at).toISOString()).toBe("2026-11-12T12:00:00.000Z");
    expect(rows[0].normalization_version).toBe(1);
    expect(rows[0].page_map).toEqual([]);
  });
  async function fresh() {
    const source={...publicPdf,sourceId:`source-${crypto.randomUUID()}`};
    await registerSource(db,source);
    return source;
  }
  function options(ingestor: SourceIngestor, at = new Date(Date.now()+60000)) {
    // Independent attempts advance the shared rate window. The injected clock
    // and live admission/CAS clock must agree, including after explicit dates.
    vi.setSystemTime(at);
    return {ingestor,preflight:fixturePreflight,now:new Date(),env:{},idempotencyKey:crypto.randomUUID()};
  }
  it("an unchanged hash creates an observation and retains the dated snapshot",async () => {
    const source=await fresh(); const ingestor=new MemorySourceIngestor(pdfResult);
    const first=await ingestSource(db,source.sourceId,options(ingestor));
    const second=await ingestSource(db,source.sourceId,options(ingestor,new Date("2026-11-13T12:00:00Z")));
    expect(second.hash).toBe(first.hash);
    expect((await db.query("SELECT * FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows).toHaveLength(1);
    expect((await db.query("SELECT * FROM rule_source_observations WHERE source_id=$1",[source.sourceId])).rows).toHaveLength(2);
  });
  it.each([
    ["truncated",{truncated:true}], ["truncated",{numPages:1,totalPages:2}],
    ["truncated",{totalPages:51,numPages:51}], ["empty_pdf",{text:"  "}],
    ["blocked_content",{text:"Please sign in to continue"}], ["blocked_content",{text:"CAPTCHA: verify you are human"}],
    ["blocked_content",{text:"# 404 Not Found\n"}],
    ["blocked_content",{text:"# Sign in\nEmail address\nPassword\n"}],
    ["blocked_content",{text:"# Not Found\nThe document is not here."}],
    ["invalid_utf8",{text:"Invalid \ud800 text"}], ["text_too_large",{text:"é".repeat(500001)}],
    ["source_http_error",{statusCode:403}], ["content_type",{contentType:"text/html"}],
    ["unregistered_url",{finalUrl:"https://unregistered.example/law.pdf"}],
    ["redirect_mismatch",{finalUrl:"https://agency.example.gov/law.pdf?changed=true"}],
    ["truncated",{totalPages:null}],
  ] as Array<[string,Partial<FetchEvidence>]>)("a %s result retains last good evidence and billed usage",async (code,override) => {
    const source=await fresh();
    const good=await ingestSource(db,source.sourceId,options(new MemorySourceIngestor(pdfResult)));
    if(!pdfResult.ok) throw new Error("fixture");
    const bad=await ingestSource(db,source.sourceId,options(new MemorySourceIngestor({ok:true,evidence:{...pdfResult.evidence,...override}})));
    expect(bad).toMatchObject({status:"failure",code});
    const snapshots=(await db.query<{hash:string}>("SELECT * FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows;
    expect(snapshots).toHaveLength(1);expect(snapshots[0].hash).toBe(good.hash);
    const observation=(await db.query<{status:string;snapshot_hash:string|null}>("SELECT * FROM rule_source_observations WHERE source_id=$1 AND status='failure'",[source.sourceId])).rows[0];
    expect(observation.snapshot_hash).toBeNull();
    expect((await db.query<{actual_credits:number}>("SELECT * FROM rule_usage WHERE job_id=$1",[bad.jobId])).rows[0].actual_credits).toBe(2);
    expect((await db.query<{last_success_at:Date;health:string}>("SELECT * FROM rule_sources WHERE source_id=$1",[source.sourceId])).rows[0]).toMatchObject({health:"failed"});
  });
  it("persists only verified physical pages, never an inferred default page",async () => {
    const source=await fresh();if(!pdfResult.ok) throw new Error("fixture");
    await ingestSource(db,source.sourceId,options(new MemorySourceIngestor({ok:true,evidence:{...pdfResult.evidence,pages:[{pageNumber:1,markdown:"Café notice."}]}})));
    expect((await db.query<{page_map:number[]}>("SELECT page_map FROM rule_source_snapshots WHERE source_id=$1",[source.sourceId])).rows[0].page_map).toEqual([{page:1,start:0,end:12}]);
  });
  it.each([{}, {RULES_LIVE_ENABLED:"true",RULES_FIRECRAWL_CREDIT_CAP:"1000"}, {RULES_LIVE_ENABLED:"true",FIRECRAWL_API_KEY:"fixture",RULES_FIRECRAWL_CREDIT_CAP:"0"}])("disabled live settings make zero preflight and provider calls",async (env) => {
    const source=await fresh(); const fetch=vi.fn();const preflight=vi.fn();
    expect(await ingestSource(db,source.sourceId,{...options({kind:"firecrawl",fetch}),env,preflight})).toMatchObject({status:"disabled"});
    expect(fetch).not.toHaveBeenCalled();expect(preflight).not.toHaveBeenCalled();
  });
  it("exhausted persisted reservations block all network traffic",async () => {
    const source=await fresh(); const fetch=vi.fn(async () => ({ok:false as const,code:"provider_unavailable",credits:null}));
    const live={kind:"firecrawl" as const,fetch};
    const env={RULES_LIVE_ENABLED:"true",FIRECRAWL_API_KEY:"fixture",RULES_FIRECRAWL_CREDIT_CAP:"51"};
    const first=await ingestSource(db,source.sourceId,{...options(live),env});
    const preflight=vi.fn(fixturePreflight);
    expect(await ingestSource(db,(await fresh()).sourceId,{...options(live),env,preflight})).toMatchObject({status:"postponed",code:"budget_exhausted"});
    expect(preflight).not.toHaveBeenCalled();expect(fetch).toHaveBeenCalledOnce();
    expect((await db.query<{state:string}>("SELECT state FROM rule_jobs WHERE id=$1",[first.jobId])).rows[0].state).toBe("uncertain");
    expect((await db.query<{settled_at:unknown}>("SELECT settled_at FROM rule_usage WHERE job_id=$1",[first.jobId])).rows[0].settled_at).toBeNull();
  });
  it("denied robots and private/unregistered redirects fail before the provider",async () => {
    for(const code of ["robots_denied","private_address","unregistered_url"]) {
      const source=await fresh();const ingestor=new MemorySourceIngestor(pdfResult);
      const result=await ingestSource(db,source.sourceId,{...options(ingestor),preflight:async () => {throw new IngestionError(code,code==="robots_denied"?"denied":"not_checked");}});
      expect(result).toMatchObject({status:"failure",code});expect(ingestor.calls).toHaveLength(0);
      expect((await db.query<{actual_credits:number}>("SELECT actual_credits FROM rule_usage WHERE job_id=$1",[result.jobId])).rows[0].actual_credits).toBe(0);
    }
  });
  it("replayed idempotency keys never repeat a provider call",async () => {
    const source=await fresh();const ingestor=new MemorySourceIngestor(pdfResult);const input=options(ingestor);
    await ingestSource(db,source.sourceId,input);
    expect(await ingestSource(db,source.sourceId,input)).toMatchObject({status:"postponed",code:"already_attempted"});
    expect(ingestor.calls).toHaveLength(1);
  });

  it("keeps a visible postponed job when the monthly budget is exhausted",async () => {
    const source=await fresh();const fetch=vi.fn();
    const result=await ingestSource(db,source.sourceId,{...options({kind:"firecrawl",fetch}),env:{RULES_LIVE_ENABLED:"true",FIRECRAWL_API_KEY:"fixture",RULES_FIRECRAWL_CREDIT_CAP:"1"}});
    expect(result).toMatchObject({status:"postponed",code:"budget_exhausted"});
    const jobs=(await db.query<{state:string;error_code:string}>("SELECT state,error_code FROM rule_jobs WHERE source_id=$1",[source.sourceId])).rows;
    expect(jobs).toEqual([{state:"postponed",error_code:"budget_exhausted"}]);expect(fetch).not.toHaveBeenCalled();
  });
  it("honors the shared host crawl delay before a provider call",async () => {
    const first=await fresh();const second=await fresh();
    const firstOptions=options(new MemorySourceIngestor(pdfResult));
    await ingestSource(db,first.sourceId,firstOptions);
    const ingestor=new MemorySourceIngestor(pdfResult);
    expect(await ingestSource(db,second.sourceId,{...options(ingestor,firstOptions.now),preflight:async (source) => ({...await fixturePreflight(source),crawlDelayMs:5000})})).toMatchObject({status:"postponed",code:"crawl_delay"});
    expect(ingestor.calls).toHaveLength(0);
  });
  it("rejects stale admin revisions before making requests",async () => {
    const source=await fresh();const ingestor=new MemorySourceIngestor(pdfResult);
    await ingestSource(db,source.sourceId,options(ingestor));
    await expect(ingestSource(db,source.sourceId,{...options(ingestor),expectedLastAttemptAt:null})).rejects.toThrow("stale_source");
    expect(ingestor.calls).toHaveLength(1);
  });

});
