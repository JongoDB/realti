import { describe, expect, it, vi } from "vitest";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { publicPdf } from "./source-fixtures";
const env={RULES_LIVE_ENABLED:"true",FIRECRAWL_API_KEY:"fixture-only",RULES_FIRECRAWL_CREDIT_CAP:"1000"};
const limits={maxBytes:20_000_000,maxTextBytes:1_000_000,maxPages:50,timeoutMs:30000};
const metadata={url:publicPdf.canonicalUrl,statusCode:200,contentType:"application/pdf",numPages:1,totalPages:1,creditsUsed:2};
describe("docs/specs/state-rules.md: basic Firecrawl REST boundary", () => {
  it("uses basic PDF parsing with fresh cache and no extraction or actions",async () => {
    const send=vi.fn(async () => new Response(JSON.stringify({success:true,data:{markdown:"Public evidence.",metadata,pages:[{pageNumber:1,markdown:"Public evidence."}]}})));
    const result=await new FirecrawlSourceIngestor(env,send).fetch(publicPdf,limits);
    expect(result).toMatchObject({ok:true,evidence:{finalUrl:publicPdf.canonicalUrl,credits:2,pages:[{pageNumber:1}]}});
    expect(send).toHaveBeenCalledOnce();
    const [,init]=send.mock.calls[0] as unknown as [string,RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({url:publicPdf.canonicalUrl,formats:["markdown"],proxy:"basic",maxAge:0,storeInCache:false,onlyMainContent:false,parsers:[{type:"pdf",maxPages:50,pages:true}],timeout:30000});
    expect(init.redirect).toBe("error");
  });
  it.each([{}, {...env,FIRECRAWL_API_KEY:""}, {...env,RULES_FIRECRAWL_CREDIT_CAP:"0"}, {...env,RULES_LIVE_ENABLED:"false"}])("never calls fetch with disabled configuration",async (disabled) => {
    const send=vi.fn();
    expect(await new FirecrawlSourceIngestor(disabled,send).fetch(publicPdf,limits)).toMatchObject({ok:false,code:"live_disabled",credits:0});
    expect(send).not.toHaveBeenCalled();
  });
  it("keeps known credits on malformed content and does not echo the body",async () => {
    const result=await new FirecrawlSourceIngestor(env,async () => new Response(JSON.stringify({success:true,data:{metadata,markdown:42}}))).fetch(publicPdf,limits);
    expect(result).toEqual({ok:false,code:"invalid_provider_result",credits:2});
  });
  it("unknown billing remains unknown after timeout",async () => {
    expect(await new FirecrawlSourceIngestor(env,async () => {throw new Error("secret provider error");}).fetch(publicPdf,limits)).toEqual({ok:false,code:"provider_unavailable",credits:null});
  });
  it("returns canonical text through the ingestor interface",async () => {
    const result=await new FirecrawlSourceIngestor(env,async () => new Response(JSON.stringify({success:true,data:{markdown:"Cafe\u0301\r\n",metadata}}))).fetch(publicPdf,limits);
    expect(result).toMatchObject({ok:true,evidence:{text:"Café\n"}});
  });

  it("computes successful PDF credits when the provider reports no credits",async()=>{
    const {creditsUsed: _ignored,...withoutCredits}=metadata;void _ignored;
    const result=await new FirecrawlSourceIngestor(env,async()=>new Response(JSON.stringify({success:true,data:{markdown:"Public",metadata:withoutCredits}}))).fetch(publicPdf,limits);
    expect(result).toMatchObject({ok:true,evidence:{credits:2}});
  });
  it.each([400,401,402,429])("settles rejected HTTP %i at zero",async(status)=>{
    expect(await new FirecrawlSourceIngestor(env,async()=>new Response("not executed",{status})).fetch(publicPdf,limits)).toMatchObject({ok:false,credits:0});
  });

  it("records conservative computed credits when the response exceeds the read limit",async()=>{
    const result=await new FirecrawlSourceIngestor(env,async()=>new Response("x".repeat(limits.maxTextBytes*4+100001))).fetch(publicPdf,{...limits,kind:"pdf"});
    expect(result).toEqual({ok:false,code:"text_too_large",credits:51});
  });
  it("an explicit provider server error returns no document and settles at zero",async()=>{
    expect(await new FirecrawlSourceIngestor(env,async()=>new Response("upstream error",{status:503})).fetch(publicPdf,limits)).toEqual({ok:false,code:"provider_service_unavailable",credits:0});
  });

  it("computes one credit for HTML when no credits are reported",async()=>{
    expect(await new FirecrawlSourceIngestor(env,async()=>new Response(JSON.stringify({success:true,data:{markdown:"Public explanation.",metadata:{url:publicPdf.canonicalUrl,statusCode:200,contentType:"text/html"}}}))).fetch(publicPdf,{...limits,kind:"html"})).toMatchObject({ok:true,evidence:{credits:1}});
  });

});
