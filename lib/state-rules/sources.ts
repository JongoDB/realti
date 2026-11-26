import "server-only";
import { createHash } from "node:crypto";
import { logEvent } from "../log";
import { isIP } from "node:net";
import { rulePdfMaxPages, ruleRequestTimeoutMs, ruleSourceMaxBytes, ruleTextMaxBytes } from "../limits";
import { canonicalEvidence } from "./source-text";
import { hostDelay, liveFirecrawl, reserveIngestion, settleIngestion } from "./jobs";
import { ingestionTransaction } from "./persistence";
import { publicAddress } from "./source-preflight";
import { checkSourceUrl, validateSource, validateSourceRegistration } from "./source-rights";
import { invalidateSourceChange, recordSourceOverdue } from "./source-invalidation";
import { sourceOverdueDeadlines } from "./freshness";
import { IngestionError, type FetchEvidence, type IngestionOptions, type IngestionResult, type Source, type SourceDb, type SourceKind } from "./source-types";

export async function registerSource(db: SourceDb, input: unknown): Promise<void> {
  const source=validateSourceRegistration(input);
  const host=source.allowedHost.replace(/^\[|\]$/g,"");
  if ((isIP(host) && !publicAddress(host)) || host==="localhost" || /\.(local|localhost|internal)$/.test(host)) throw new IngestionError("private_address");
  await db.query(`INSERT INTO rule_sources (source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,max_pdf_pages,interval_days)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[source.sourceId,source.canonicalUrl,source.publisher,source.rights,source.permissionNotes,source.allowedHost,source.allowedPath,source.maxPdfPages,source.intervalDays]);
  logEvent({event:"rules.source_registered",msg:"Public rule source registered",sourceId:source.sourceId});
}
export async function sourceById(db: SourceDb, sourceId: string): Promise<Source> {
  const {rows}=await db.query<Source>(`SELECT source_id AS "sourceId",canonical_url AS "canonicalUrl",publisher,rights,permission_notes AS "permissionNotes",allowed_host AS "allowedHost",allowed_path AS "allowedPath",max_pdf_pages AS "maxPdfPages",interval_days AS "intervalDays" FROM rule_sources WHERE source_id=$1`,[sourceId]);
  if(!rows[0]) throw new IngestionError("source_not_found");
  return validateSource(rows[0]);
}

function validateEvidence(e: FetchEvidence, source: Source, finalUrl: string, kind: SourceKind, maxPages: number) {
  const url=checkSourceUrl(source,e.finalUrl);
  const expected=new URL(finalUrl);
  if (url.host!==expected.host || url.pathname!==expected.pathname || url.search!==expected.search) throw new IngestionError("redirect_mismatch");
  if(e.statusCode===429) throw new IngestionError("source_http_429");
  if(Number.isInteger(e.statusCode) && e.statusCode>=500 && e.statusCode<600) throw new IngestionError("source_http_5xx");
  if(!Number.isInteger(e.statusCode) || e.statusCode<200 || e.statusCode>=300) throw new IngestionError("source_http_error");
  const contentType=e.contentType.split(";")[0].trim().toLowerCase();
  if(kind==="pdf" ? contentType!=="application/pdf" : !["text/html","application/xhtml+xml"].includes(contentType)) throw new IngestionError("content_type");
  if(e.truncated || e.warning) throw new IngestionError("truncated");
  if(kind==="pdf" && (!Number.isInteger(e.totalPages) || !Number.isInteger(e.numPages) || (e.totalPages ?? 0)<1 || (e.totalPages ?? 0)>maxPages || e.numPages!==e.totalPages)) throw new IngestionError("truncated");
  const {text,pages,normalizationVersion}=canonicalEvidence(e);
  if(!text.trim()) throw new IngestionError(kind==="pdf"?"empty_pdf":"empty_source");
  if(Buffer.byteLength(text,"utf8")>ruleTextMaxBytes) throw new IngestionError("text_too_large");
  if(!text.isWellFormed() || /[\u0000\ufffd]/.test(text)) throw new IngestionError("invalid_utf8");
  // Conservative challenge/error detection, never treat an error page as repeal.
  if(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:(?:error\s+)?(?:5\d\d|429)[\t :–-]+)?(?:internal server error|bad gateway|service unavailable|gateway time(?:out|d out)|not implemented|http version not supported|too many requests)\s*(?:\n|$)/i.test(text)) throw new IngestionError("source_error_page");
  if(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:sign[ -]?in|log[ -]?in|not found|forbidden)\s*(?:\n|$)|captcha|verify (?:that )?you are human|checking your browser|access denied|sign in to (?:continue|view)|log ?in (?:required|to (?:continue|view))|(?:^|\n)\s*(?:#{1,6}\s*)?(?:404(?: not found)?|page not found)\s*(?:\n|$)/i.test(text)) throw new IngestionError("blocked_content");
  if(!Number.isFinite(Date.parse(e.retrievedAt))) throw new IngestionError("invalid_metadata");
  if(pages.some(p=>p.page<1||p.page>maxPages||p.page>(e.totalPages ?? maxPages))||new Set(pages.map(p=>p.page)).size!==pages.length) throw new IngestionError("invalid_page_map");
  return {text,pages,normalizationVersion};
}
export async function ingestSource(db: SourceDb, sourceId: string, options: IngestionOptions): Promise<IngestionResult> {
  const {env,ingestor,now}=options;
  const live=ingestor.kind==="firecrawl";
  const gate=liveFirecrawl(env);
  // Before DNS, robots, preflight, or the provider. Fakes need no credentials.
  if(live && !gate.enabled) return {status:"disabled",code:"live_disabled"};
  const source=await sourceById(db,sourceId);
  // Recovery must not make a pre-overdue independent check authoritative again.
  // Commit the deadline fence before any preflight/provider work can succeed.
  await ingestionTransaction(db,async()=>{
    const current=(await db.query<{intervalDays:number;lastSuccessAt:Date|string|null;nextDueAt:Date|string}>(`SELECT interval_days AS "intervalDays",last_success_at AS "lastSuccessAt",next_due_at AS "nextDueAt" FROM rule_sources WHERE source_id=$1 FOR UPDATE`,[sourceId])).rows[0];
    if(current)for(const deadline of sourceOverdueDeadlines(current,now))await recordSourceOverdue(db,sourceId,deadline,now);
  },false);
  const maxPages=source.maxPdfPages ?? rulePdfMaxPages;
  const reservation=await reserveIngestion(db,source,options.idempotencyKey,maxPages+1,gate.cap,live,now,options.expectedLastAttemptAt);
  if(!reservation.ok) return {status:"postponed",code:reservation.code,jobId:reservation.jobId};
  const {jobId,attempt}=reservation;
  let robots:"allowed"|"denied"|"unavailable"|"not_checked"="not_checked";
  let credits:number|null=0;
  try {
    const preflight=await options.preflight(source); robots=preflight.robotsDecision;
    if(await hostDelay(db,source,jobId,preflight.crawlDelayMs,live?new Date():now)) throw new IngestionError("crawl_delay");
    // From this point until a validated usage result arrives, billing is uncertain.
    credits=null;
    const result=await ingestor.fetch({...source,canonicalUrl:preflight.finalUrl},{maxBytes:ruleSourceMaxBytes,maxTextBytes:ruleTextMaxBytes,maxPages,timeoutMs:ruleRequestTimeoutMs,kind:preflight.kind});
    credits=result.ok?result.evidence.credits:result.credits;
    if(credits!==null && (!Number.isSafeInteger(credits) || credits<0)) {credits=null;throw new IngestionError("invalid_usage");}
    if(!result.ok) throw new IngestionError(result.code);
    const evidence=result.evidence;
    const {text,pages,normalizationVersion}=validateEvidence(evidence,source,preflight.finalUrl,preflight.kind,maxPages);
    const hash=createHash("sha256").update(text,"utf8").digest("hex");
    await ingestionTransaction(db,async () => {
      // The job row is the only mutable owner of this attempt. Hold its CAS
      // lock through the entire evidence/observation/usage transaction. Import
      // touches immutable source/hash rows, protected by unique keys and FKs.
      const claim=await db.query("UPDATE rule_jobs SET state='leased' WHERE id=$1 AND state='leased' AND attempts=$2 AND lease_until>$3 RETURNING id",[jobId,attempt,live?new Date():now]);
      if(!claim.rows.length)throw new IngestionError("lease_lost");
      // Serialize successful transitions of this source before inspecting its
      // previous observation. Separate jobs cannot both claim the same change.
      await db.query("SELECT source_id FROM rule_sources WHERE source_id=$1 FOR UPDATE",[sourceId]);
      const previous=(await db.query<{snapshot_hash:string|null}>("SELECT snapshot_hash FROM rule_source_observations WHERE source_id=$1 AND status IN ('success','imported') ORDER BY retrieved_at DESC,id DESC LIMIT 1",[sourceId])).rows[0];
      await db.query(`INSERT INTO rule_source_snapshots (source_id,hash,normalized_text,final_url,fetched_at,provider_version,parser_version,normalization_version,page_map)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$9,$8) ON CONFLICT (source_id,hash) DO NOTHING`,[sourceId,hash,text,evidence.finalUrl,evidence.retrievedAt,evidence.providerVersion,evidence.parserVersion,JSON.stringify(pages),normalizationVersion]);
      await db.query("INSERT INTO rule_source_observations (source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$4,'success','allowed')",[sourceId,hash,now,evidence.retrievedAt]);
      const due=new Date(evidence.retrievedAt); due.setUTCDate(due.getUTCDate()+source.intervalDays); due.setUTCHours(23,59,59,0);
      await db.query("UPDATE rule_sources SET last_success_at=$2,next_due_at=$3,health='healthy' WHERE source_id=$1",[sourceId,evidence.retrievedAt,due]);
      if(previous?.snapshot_hash && previous.snapshot_hash!==hash)await invalidateSourceChange(db,{sourceId,oldHash:previous.snapshot_hash,newHash:hash,jobId,now:live?new Date():now});
      await settleIngestion(db,jobId,credits,"succeeded",null,live?new Date():now);
    },false,"10s");
    logEvent({event:"rules.ingested",msg:"Rule source checked",sourceId,jobId,contentHash:hash});
    return {status:"success",hash,jobId};
  } catch(error) {
    const code=error instanceof IngestionError?error.code:"ingestion_failed";
    if(error instanceof IngestionError && error.robotsDecision!=="not_checked") robots=error.robotsDecision;
    const postponed=["provider_account_unavailable","provider_service_unavailable","provider_http_429","request_timeout","robots_unavailable","preflight_timeout","crawl_delay","ingestion_busy","rate_limited","concurrency_limited"].includes(code);
    await ingestionTransaction(db,async () => {
      if(!postponed) {
        await db.query("INSERT INTO rule_source_observations (source_id,attempted_at,status,robots_decision) VALUES ($1,$2,'failure',$3)",[sourceId,now,robots]);
        await db.query("UPDATE rule_sources SET health=$2 WHERE source_id=$1",[sourceId,robots==="denied"?"blocked":"failed"]);
      }
      await settleIngestion(db,jobId,credits,postponed?"postponed":"failed",code,live?new Date():now);
    },false);
    logEvent({event:postponed?"rules.ingestion_postponed":"rules.ingestion_failed",msg:postponed?"Rule source check postponed":"Rule source check failed",sourceId,jobId,code});
    return {status:postponed?"postponed":"failure",code,jobId};
  }
}
