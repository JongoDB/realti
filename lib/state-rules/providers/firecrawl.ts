import "server-only";
import { canonicalText } from "../source-text";
import { z } from "zod";
import { liveFirecrawl } from "../jobs";
import { boundedText } from "../source-preflight";
import { checkSourceUrl } from "../source-rights";
import type { FetchResult, Source, SourceIngestor, SourceLimits } from "../source-types";

const resultSchema=z.object({success:z.literal(true),data:z.object({
  markdown:z.string(), pages:z.array(z.object({pageNumber:z.number().int().positive(),markdown:z.string()})).nullish(),
  warning:z.string().nullish(), metadata:z.object({
    url:z.url(),statusCode:z.number().int(),contentType:z.string(),
    numPages:z.number().int().nonnegative().nullish(),totalPages:z.number().int().nonnegative().nullish(),
    error:z.string().nullish(),
  }),
})});
function reportedCredits(input: unknown,limits:SourceLimits): number|null {
  if(typeof input!=="object" || input===null) return null;
  const value=input as {creditsUsed?:unknown;data?:{metadata?:{creditsUsed?:unknown;numPages?:unknown;contentType?:unknown}}};
  const credits=value.data?.metadata?.creditsUsed ?? value.creditsUsed;
  if(typeof credits==="number" && Number.isSafeInteger(credits) && credits>=0) return credits;
  const metadata=value.data?.metadata;
  const pdf=limits.kind==="pdf"||metadata?.contentType==="application/pdf";
  if(!pdf && (limits.kind==="html"||typeof metadata?.contentType==="string")) return 1;
  return typeof metadata?.numPages==="number" && Number.isInteger(metadata.numPages) && metadata.numPages>=0 ? metadata.numPages+1:null;
}
async function quotaRejected(response:Response):Promise<boolean>{
  try{
    const payload:unknown=JSON.parse(await boundedText(response,16_384));
    const parsed=z.object({code:z.string().max(128).optional(),error:z.string().max(4096).optional()}).safeParse(payload);
    if(!parsed.success)return false;
    const code=parsed.data.code?.toLowerCase();
    if(code&&["insufficient_credits","credit_limit_exceeded","credits_exhausted","quota_exceeded"].includes(code))return true;
    return /\b(?:insufficient|not enough|out of) credits?\b|\bcredits? (?:limit )?(?:exceeded|exhausted)\b|\bquota\b[^\n]{0,40}\b(?:exceeded|exhausted|reached)\b/i.test(parsed.data.error??"");
  }catch{return false;}
}
export class FirecrawlSourceIngestor implements SourceIngestor {
  readonly kind="firecrawl";
  constructor(private env: Readonly<Record<string,string|undefined>>,private send: typeof fetch=fetch) {}
  async fetch(source: Source,limits: SourceLimits): Promise<FetchResult> {
    if(!liveFirecrawl(this.env).enabled) return {ok:false,code:"live_disabled",credits:0};
    try {checkSourceUrl(source,source.canonicalUrl);} catch {return {ok:false,code:"rights_denied",credits:0};}
    let credits:number|null=null;
    try {
      const response=await this.send("https://api.firecrawl.dev/v2/scrape",{
        method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(limits.timeoutMs+5000),
        headers:{"Content-Type":"application/json",Authorization:`Bearer ${this.env.FIRECRAWL_API_KEY!.trim()}`},
        body:JSON.stringify({url:source.canonicalUrl,formats:["markdown"],proxy:"basic",maxAge:0,storeInCache:false,onlyMainContent:false,parsers:[{type:"pdf",maxPages:limits.maxPages,pages:true}],timeout:limits.timeoutMs}),
      });
      // Account rejection returns no document with the basic scrape options.
      // A target-site 403 in successful metadata remains a billed source error.
      if([401,402,403].includes(response.status)){await response.body?.cancel().catch(()=>{});return {ok:false,code:"provider_account_unavailable",credits:0};}
      if(response.status===429)return {ok:false,code:await quotaRejected(response)?"provider_account_unavailable":"provider_service_unavailable",credits:0};
      if(response.status===408){await response.body?.cancel().catch(()=>{});return {ok:false,code:"request_timeout",credits:0};}
      if(response.status>=400&&response.status<500) {await response.body?.cancel().catch(()=>{});return {ok:false,code:"provider_http_error",credits:response.status===400?0:null};}
      if(response.status>=500) {await response.body?.cancel().catch(()=>{});return {ok:false,code:"provider_service_unavailable",credits:0};}
      const body=await boundedText(response,limits.maxTextBytes*4+100000);
      let payload:unknown;
      try{payload=JSON.parse(body);}catch{return {ok:false,code:"invalid_provider_result",credits};}
      credits=reportedCredits(payload,limits);
      if(!response.ok) return {ok:false,code:"provider_http_error",credits};
      const parsed=resultSchema.safeParse(payload);
      if(!parsed.success) return {ok:false,code:"invalid_provider_result",credits};
      const {data}=parsed.data;
      if(data.metadata.statusCode===429)return {ok:false,code:"source_http_429",credits};
      if(data.metadata.statusCode>=500&&data.metadata.statusCode<600)return {ok:false,code:"source_http_5xx",credits};
      if(data.metadata.statusCode<200||data.metadata.statusCode>=300)return {ok:false,code:"source_http_error",credits};
      if(data.metadata.error) return {ok:false,code:"source_error_page",credits};
      return {ok:true,evidence:{
        text:canonicalText(data.markdown),finalUrl:data.metadata.url,retrievedAt:new Date().toISOString(),
        providerVersion:"firecrawl-rest-v2",parserVersion:"firecrawl-pdf-default-v2",
        statusCode:data.metadata.statusCode,contentType:data.metadata.contentType,
        numPages:data.metadata.numPages ?? null,totalPages:data.metadata.totalPages ?? null,
        pages:data.pages ?? [],credits,warning:!!data.warning,
      }};
    } catch(error) {
      if(error instanceof Error && error.message==="response_too_large") return {ok:false,code:"text_too_large",credits:limits.kind==="html"?1:limits.maxPages+1};
      return {ok:false,code:"provider_unavailable",credits};
    }
  }
}
