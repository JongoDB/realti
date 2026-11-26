import { logEvent } from "../log";
import { z } from "zod";
import { AIError, type AIStageMetadata, type RuleAI, type SnapshotSection } from "./ai-types";
import { prepareCheckRequest, prepareDraftRequest, ruleDraftBriefSchema, parseCheckOutput, validateDraftCandidate } from "./ai-wire";
import { ruleAIAvailability } from "./providers/ai-gateway";
import { ruleSchema, ruleContentHash,  type Rule } from "./model";
import { evidenceDigest, evidenceForRule, snapshotEvidence, sourceParagraphs, validateRuleDateEvidence } from "./review-evidence";
import { isRulesOwner, reviewTransaction, seedImportedRuleStatuses } from "./review";
import type { RulesConnection } from "./persistence";
import type { ReviewActor, ReviewResult, RuleCandidateContext } from "./review-types";

const allowance=z.enum(["initial","monthly"]);
const revision=z.number().int().positive();
const ruleId=z.string().regex(/^[A-Za-z0-9._-]{1,200}$/);
const selection=z.strictObject({sourceId:ruleId,snapshotHash:z.string().regex(/^[a-f0-9]{64}$/),firstParagraph:revision,lastParagraph:revision}).refine(s=>s.lastParagraph>=s.firstParagraph);
const draftInput=z.strictObject({requestId:z.uuid(),brief:ruleDraftBriefSchema,selections:z.array(selection).min(1).max(20),budgetBucket:allowance});
const checkInput=z.union([
 z.strictObject({requestId:z.uuid(),itemId:z.uuid(),expectedRevision:revision,budgetBucket:allowance}),
 z.strictObject({requestId:z.uuid(),ruleId,version:revision,expectedRevision:revision,budgetBucket:allowance}),
]);
type DraftInput=z.infer<typeof draftInput>;
type CheckInput=z.infer<typeof checkInput>;
type Work={stage:"draft";input:DraftInput}|{stage:"check";input:CheckInput};
type Cursor={work:Work;workHash:string};
type Target={rule:Rule;context:RuleCandidateContext;itemId:string|null;revision:number;status?:string};
type Environment=Readonly<Record<string,string|undefined>>;
const pendingCode="billing_unsettled";

async function target(db:RulesConnection,input:CheckInput):Promise<Target|{code:string}> {
 if("itemId" in input){
  const row=(await db.query<{candidate:unknown;context:RuleCandidateContext;revision:number;state:string}>("SELECT candidate,context,revision,state FROM rule_review_items WHERE id=$1 FOR UPDATE",[input.itemId])).rows[0];
  if(!row||!row.candidate)return {code:"not_found"};
  if(Number(row.revision)!==input.expectedRevision||row.state!=="pending")return {code:"stale_rule"};
  return {rule:ruleSchema.parse(row.candidate),context:row.context,itemId:input.itemId,revision:Number(row.revision)};
 }
 await seedImportedRuleStatuses(db);
 const row=(await db.query<{envelope:unknown;pack:RuleCandidateContext;revision:number;status:string}>(`SELECT v.envelope,r.pack,p.revision,p.status FROM state_rule_versions v
 JOIN state_pack_releases r ON r.id=v.pack_id JOIN rule_status_projection p USING(rule_id,version)
 WHERE v.rule_id=$1 AND v.version=$2 FOR UPDATE OF p`,[input.ruleId,input.version])).rows[0];
 if(!row)return {code:"not_found"};
 if(Number(row.revision)!==input.expectedRevision)return {code:"stale_rule"};
 if(row.status==="retired")return {code:"retired_rule"};
 return {rule:ruleSchema.parse(row.envelope),context:row.pack,itemId:null,revision:Number(row.revision),status:row.status};
}
async function draftEvidence(db:RulesConnection,input:DraftInput,now:Date){
 const sections:SnapshotSection[]=[];
 for(const selected of input.selections){
  const found=await snapshotEvidence(db,selected.sourceId,selected.snapshotHash,now);
  if(!found.ok)return found;if(!found.current)return {ok:false as const,code:"evidence_stale"};
  const paragraphs=sourceParagraphs(found.row.normalized_text);
  const first=paragraphs[selected.firstParagraph-1],last=paragraphs[selected.lastParagraph-1];
  if(!first||!last)return {ok:false as const,code:"validation"};
  sections.push({sourceId:selected.sourceId,snapshotHash:selected.snapshotHash,text:found.row.normalized_text.slice(first.start,last.end),start:first.start,end:last.end,
   locator:{section:`paragraphs ${selected.firstParagraph}-${selected.lastParagraph}`,page:null},rights:found.row.rights as SnapshotSection["rights"]});
 }
 return {ok:true as const,sections};
}
function cost(stage:"draft"|"check",metadata?:AIStageMetadata){
 const usage=metadata?.usage;
 if(!usage||!Number.isSafeInteger(usage.inputTokens)||!Number.isSafeInteger(usage.outputTokens)||usage.inputTokens<0||usage.outputTokens<0)return null;
 return usage.inputTokens*(stage==="draft"?2:4)+usage.outputTokens*(stage==="draft"?10:20);
}
async function budgetTransaction<T>(db:RulesConnection,work:()=>Promise<T>){
 return reviewTransaction(db,async()=>{await db.query("SELECT pg_advisory_xact_lock(104,138)");return work();});
}
async function queueFailure(db:RulesConnection,rule:Pick<Rule,"ruleId"|"version">,code:string,workHash:string,now:Date){
 await db.query(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,findings,created_at,updated_at)
 VALUES($1,$2,$3,$4,$5,$6,$6) ON CONFLICT(dedupe_key) DO NOTHING`,[rule.ruleId,rule.version,code==="input_too_large"?"insufficient_evidence":code,`ai:${workHash}:${code}`,JSON.stringify([{field:"ai",finding:code==="input_too_large"?"input_bound":code,spans:[]}]),now]);
}
async function run(db:RulesConnection,actor:ReviewActor,work:Work,env:Environment,ai:RuleAI,now:Date,retry=false):Promise<ReviewResult<{jobId:string;itemId?:string;revision?:number;result?:string}>>{
 if(!isRulesOwner(actor,env))return {ok:false,code:"not_found"};
 const available=ruleAIAvailability(env,work.input.budgetBucket);
 if(!available.enabled)return {ok:false,code:"disabled"};
 // Same logical work cannot reset its attempt limit by choosing a new request UUID.
 const semantic={...work.input};
 Reflect.deleteProperty(semantic,"requestId");
 Reflect.deleteProperty(semantic,"budgetBucket");
 const workHash=evidenceDigest({stage:work.stage,input:semantic});
 const prepared=await budgetTransaction(db,async()=>{
  const privacy=(await db.query("SELECT id FROM rule_review_items WHERE cause='privacy_evidence' AND state='pending' LIMIT 1")).rows;
  if(privacy.length)return {ok:false as const,code:"privacy_evidence"};
  await db.query("UPDATE rule_jobs SET state='uncertain',error_code='lease_expired',finished_at=lease_until,lease_until=NULL WHERE job_type LIKE 'rule_ai_%' AND state='leased' AND lease_until<=$1",[now]);
  const old=(await db.query<{id:string;state:string;attempts:number;settled_at:Date|null}>(`SELECT j.id,j.state,j.attempts,u.settled_at FROM rule_jobs j LEFT JOIN rule_usage u ON u.job_id=j.id
   WHERE j.job_type=$1 AND j.idempotency_key LIKE $2 ORDER BY j.attempts DESC`,[`rule_ai_${work.stage}`,`${workHash}:%`])).rows;
  if(old.some(j=>j.state==="leased"))return {ok:false as const,code:"already_attempted"};
  if(old.some(j=>!j.settled_at&&j.state==="uncertain"))return {ok:false as const,code:retry?pendingCode:"already_attempted"};
  if(old.some(j=>j.state==="succeeded"))return {ok:false as const,code:"already_attempted"};
  if(old.length&&!retry)return {ok:false as const,code:"already_attempted"};
  if(old.length>=3)return {ok:false as const,code:"attempt_limit"};
  let selected:Target|undefined,sections:SnapshotSection[];
  if(work.stage==="draft"){
   if(work.input.budgetBucket==="initial"){
    if(work.input.brief.version!==1||!["PA","MD","NC"].includes(work.input.brief.state))return {ok:false as const,code:"allowance_scope"};
    if((await db.query("SELECT id FROM rule_review_items WHERE rule_id=$1 AND cause='candidate' AND candidate IS NOT NULL LIMIT 1",[work.input.brief.ruleId])).rows.length)return {ok:false as const,code:"allowance_scope"};
    // Claim the lifetime purpose at reservation time, before a provider can
    // return a candidate. Different paragraph selections cannot race this claim.
    const priorPurpose=await db.query(`SELECT id FROM rule_jobs WHERE job_type='rule_ai_draft'
      AND left(idempotency_key,64)<>$2
      AND (CASE WHEN job_type='rule_ai_draft' THEN cursor::jsonb ELSE NULL END)#>>'{work,input,brief,ruleId}'=$1 LIMIT 1`,[work.input.brief.ruleId,workHash]);
    if(priorPurpose.rows.length)return {ok:false as const,code:"allowance_scope"};
    if((await db.query("SELECT id FROM state_pack_releases WHERE state=$1 LIMIT 1",[work.input.brief.state])).rows.length)return {ok:false as const,code:"allowance_scope"};
   }
   const evidence=await draftEvidence(db,work.input,now);if(!evidence.ok)return evidence;sections=evidence.sections;
  }else{
   const loaded=await target(db,work.input);if("code" in loaded)return {ok:false as const,code:loaded.code};selected=loaded;
   if(work.input.budgetBucket==="initial"){
    if(!selected.itemId||selected.rule.version!==1||selected.revision!==1||!["PA","MD","NC"].includes(selected.rule.scope.state)||(await db.query("SELECT id FROM state_pack_releases WHERE state=$1 LIMIT 1",[selected.rule.scope.state])).rows.length)return {ok:false as const,code:"allowance_scope"};
    const origin=await db.query("SELECT c.id FROM rule_checks c JOIN rule_usage u ON u.job_id=c.job_id WHERE c.review_item_id=$1 AND c.stage='draft' AND c.result='drafted' AND u.provider='rule_ai' AND u.budget_bucket='initial' LIMIT 1",[selected.itemId]);
    if(!origin.rows.length)return {ok:false as const,code:"allowance_scope"};
   }
   const evidence=await evidenceForRule(db,selected.rule,selected.context,now);if(!evidence.ok)return evidence;sections=evidence.sections;
  }
  let wire;
  try{wire=work.stage==="draft"?prepareDraftRequest(work.input.brief,sections,1,available.path!):prepareCheckRequest(selected!.rule,sections,available.path!);}
  catch(error){const code=error instanceof AIError?error.code:"invalid_input";await queueFailure(db,work.stage==="draft"?work.input.brief:selected!.rule,code,workHash,now);return {ok:false as const,code};}
  const period=work.input.budgetBucket==="initial"?"lifetime":now.toISOString().slice(0,7);
  const used=Number((await db.query<{used:string}>(`SELECT coalesce(sum(CASE WHEN settled_at IS NULL THEN reserved_cost_micros ELSE actual_cost_micros END),0) AS used
    FROM rule_usage WHERE provider='rule_ai' AND budget_bucket=$1 AND period=$2`,[work.input.budgetBucket,period])).rows[0].used);
  if(used+wire.reservedCostMicros>available.budgetMicros){await queueFailure(db,work.stage==="draft"?work.input.brief:selected!.rule,"budget_exhausted",workHash,now);return {ok:false as const,code:"budget_exhausted"};}
  const cursor:Cursor={work,workHash};
  const id=(await db.query<{id:string}>(`INSERT INTO rule_jobs(job_type,idempotency_key,state,attempts,cursor,lease_until,started_at,created_at)
   VALUES($1,$2,'leased',$3,$4,$5,$6,$6) RETURNING id`,[`rule_ai_${work.stage}`,`${workHash}:${old.length+1}`,old.length+1,JSON.stringify(cursor),new Date(now.getTime()+170_000),now])).rows[0].id;
  await db.query(`INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_input_tokens,reserved_output_tokens,reserved_cost_micros,reserved_at)
   VALUES($1,'rule_ai',$2,$3,$4,8192,$5,$6)`,[id,work.input.budgetBucket,period,wire.inputTokenUpperBound,wire.reservedCostMicros,now]);
  return {ok:true as const,id,selected,sections,wire};
 });
 if(!prepared.ok)return prepared;
 const {id,selected,sections,wire}=prepared;
 let metadata:AIStageMetadata|undefined;
 try{
  const output=work.stage==="draft"?await ai.draft(work.input.brief,sections,1):await ai.check({...selected!.rule,reviewer:null,lastVerifiedAt:null,status:"AI-drafted"},sections);
  metadata=output.metadata;
  if(!metadata.usage||metadata.usage.inputTokens>wire.inputTokenUpperBound||metadata.usage.outputTokens>8192)throw new AIError("invalid_output",metadata);
  return await budgetTransaction(db,async()=>{
   const lease=(await db.query("SELECT id FROM rule_jobs WHERE id=$1 AND state='leased' AND lease_until>$2 FOR UPDATE",[id,new Date()])).rows;
   if(!lease.length)throw new AIError("incomplete",metadata);
   let candidate:Rule,result:string,findings:unknown[],itemId=selected?.itemId??null;
   if(work.stage==="draft"){
    if(!("candidate" in output))throw new AIError("invalid_output",metadata);
    candidate=validateDraftCandidate(output.candidate,work.input.brief,sections);result="drafted";findings=[];
    if(!validateRuleDateEvidence(candidate,sections.map(s=>s.text)))throw new AIError("invalid_output",output.metadata);
    const brief=work.input.brief;
    if(candidate.ruleId!==brief.ruleId||candidate.version!==brief.version||candidate.scope.state!==brief.state||candidate.effect.kind!==brief.effectKind||candidate.status!=="AI-drafted"||candidate.reviewer!==null)throw new AIError("invalid_output",metadata);
    const context:RuleCandidateContext={schemaVersion:1,state:brief.state,facts:brief.facts,calendars:[],countyTimeZones:[]};
    
    // Complete quote/source validation uses persisted evidence, not model source objects.
    const evidence=await evidenceForRule(db,candidate,context,new Date());if(!evidence.ok)throw new AIError("invalid_output",metadata);

    itemId=(await db.query<{id:string}>(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash,evidence_hash,created_at,updated_at)
     VALUES($1,$2,'candidate',$3,$4,$5,$6,$7,$8,$8) RETURNING id`,[candidate.ruleId,candidate.version,`candidate:${workHash}`,JSON.stringify(candidate),JSON.stringify(context),ruleContentHash(candidate),evidence.evidenceHash,now])).rows[0].id;
   }else{
    const current=await target(db,work.input);if("code" in current)throw new AIError("incomplete",metadata);
    candidate=current.rule;
    if(ruleContentHash(candidate)!==ruleContentHash(selected!.rule))throw new AIError("incomplete",metadata);
    if(!("result" in output))throw new AIError("invalid_output",metadata);
    const parsed=parseCheckOutput({result:output.result,findings:output.findings},sections);result=parsed.result;findings=parsed.findings;
    const currentEvidence=await evidenceForRule(db,candidate,current.context,new Date());
    if(!currentEvidence.ok||currentEvidence.evidenceHash!==evidenceDigest(sections))throw new AIError("incomplete",metadata);
   }
   const contentHash=ruleContentHash(candidate),evidenceHash=evidenceDigest(sections);
   await recordCheck(db,{id,itemId,candidate,contentHash,evidenceHash,result,findings,metadata:output.metadata,now,stage:work.stage});
   if(work.stage==="check"&&result!=="pass")await db.query(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,content_hash,evidence_hash,findings,created_at,updated_at,candidate,context)
    VALUES($1,$2,'checker',$3,$4,$5,$6,$7,$7,$8,$9) ON CONFLICT(dedupe_key) DO NOTHING`,[candidate.ruleId,candidate.version,`checker:${workHash}`,contentHash,evidenceHash,JSON.stringify(findings),now,JSON.stringify(candidate),JSON.stringify({...selected!.context,...(selected!.itemId?{candidateItemId:selected!.itemId}:{})})]);
   await finish(db,id,work.stage,metadata,"succeeded",null,now);
   logEvent({event:work.stage==="draft"?"rules.ai_drafted":"rules.ai_checked",msg:"",ruleId:candidate.ruleId,ruleVersion:candidate.version,jobId:id,contentHash,evidenceHash,promptHash:output.metadata.promptHash,inputHash:output.metadata.inputHash,schemaVersion:1,effort:output.metadata.effort,inputTokens:output.metadata.usage?.inputTokens,outputTokens:output.metadata.usage?.outputTokens,reservedCostMicros:wire.reservedCostMicros,actualCostMicros:cost(work.stage,output.metadata)??undefined,requestedModel:output.metadata.requestedModel,returnedModel:output.metadata.returnedModel,provider:"anthropic",requestId:output.metadata.requestId});
   return {ok:true as const,jobId:id,...(itemId?{itemId}:{}),revision:selected?.revision??1,result};
  });
 }catch(error){
  const failure=error instanceof AIError?error:new AIError("invalid_output",metadata);metadata=failure.metadata??metadata;
  await budgetTransaction(db,async()=>{await finish(db,id,work.stage,metadata,"failed",failure.code,now);
   if(metadata){
    const rule=work.stage==="check"?selected!.rule:work.input.brief;
    const code=["refusal","max_tokens","invalid_output"].includes(failure.code)?failure.code:"failure";
    await recordCheck(db,{id,itemId:selected?.itemId??null,candidate:rule,contentHash:work.stage==="check"?ruleContentHash(selected!.rule):workHash,evidenceHash:evidenceDigest(sections),result:code,findings:[{field:"ai",finding:failure.code,spans:[]}],metadata,now,stage:work.stage});
   }
   await queueFailure(db,work.stage==="draft"?work.input.brief:selected!.rule,failure.code,workHash,now);});
  logEvent({event:"rules.ai_failed",msg:"",level:"warn",jobId:id,ruleId:work.stage==="draft"?work.input.brief.ruleId:selected!.rule.ruleId,code:failure.code});
  return {ok:false,code:failure.code};
 }
}
async function recordCheck(db:RulesConnection,input:{id:string;itemId:string|null;candidate:Pick<Rule,"ruleId"|"version">;stage:"draft"|"check";contentHash:string;evidenceHash:string;result:string;findings:unknown[];metadata:AIStageMetadata;now:Date}){
 const m=input.metadata;
 await db.query(`INSERT INTO rule_checks(review_item_id,job_id,rule_id,version,stage,content_hash,evidence_hash,result,findings,provider,requested_model,returned_model,prompt_version,prompt_hash,schema_version,input_hash,input_tokens,output_tokens,effort,request_id,retention_evidence,checked_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,[input.itemId,input.id,input.candidate.ruleId,input.candidate.version,input.stage,input.contentHash,input.evidenceHash,input.result,JSON.stringify(input.findings),m.upstreamProvider??null,m.requestedModel,m.returnedModel??null,m.promptVersion,m.promptHash,m.schemaVersion,m.inputHash,m.usage?.inputTokens??null,m.usage?.outputTokens??null,m.effort,m.requestId??null,JSON.stringify({...m.privacy,staticHash:m.staticHash??null,stopReason:m.stopReason??null}),input.now]);
}
async function finish(db:RulesConnection,id:string,stage:"draft"|"check",metadata:AIStageMetadata|undefined,state:"failed"|"succeeded",code:string|null,now:Date){
 const actual=cost(stage,metadata);
 const knownZero=["provider_denied","disabled"].includes(code??"");
 const settlement=await db.query(`UPDATE rule_usage SET actual_input_tokens=$2,actual_output_tokens=$3,actual_cost_micros=$4,settled_at=$5 WHERE job_id=$1 AND settled_at IS NULL RETURNING job_id`,[id,metadata?.usage?.inputTokens??null,metadata?.usage?.outputTokens??null,actual??(knownZero?0:null),actual!==null||knownZero?now:null]);
 if(settlement.rows.length) await db.query("UPDATE rule_jobs SET state=CASE WHEN state='uncertain' AND $2<>'uncertain' THEN 'failed' ELSE $2 END,error_code=$3,finished_at=$4,lease_until=NULL WHERE id=$1 AND state IN ('leased','uncertain')",[id,actual!==null||knownZero?state:"uncertain",code,now]);
}
export async function draftRule(db:RulesConnection,actor:ReviewActor,input:unknown,env:Environment,ai:RuleAI,now=new Date()){
 if(!isRulesOwner(actor,env))return {ok:false as const,code:"not_found"};
 const parsed=draftInput.safeParse(input);if(!parsed.success)return {ok:false as const,code:"validation"};
 return run(db,actor,{stage:"draft",input:parsed.data},env,ai,now);
}
export async function checkRule(db:RulesConnection,actor:ReviewActor,input:unknown,env:Environment,ai:RuleAI,now=new Date()){
 if(!isRulesOwner(actor,env))return {ok:false as const,code:"not_found"};
 const parsed=checkInput.safeParse(input);if(!parsed.success)return {ok:false as const,code:"validation"};
 return run(db,actor,{stage:"check",input:parsed.data},env,ai,now);
}
export async function retryRuleAI(db:RulesConnection,actor:ReviewActor,input:unknown,env:Environment,ai:RuleAI,now=new Date()){
 if(!isRulesOwner(actor,env))return {ok:false as const,code:"not_found"};
 const parsed=z.strictObject({jobId:z.uuid()}).safeParse(input);if(!parsed.success)return {ok:false as const,code:"validation"};
 const row=(await db.query<{cursor:string;state:string;settled_at:Date|null}>("SELECT j.cursor,j.state,u.settled_at FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.id=$1 AND j.job_type LIKE 'rule_ai_%'",[parsed.data.jobId])).rows[0];
 if(!row)return {ok:false as const,code:"not_found"};
 if(!row.settled_at)return {ok:false as const,code:"billing_unsettled"};
 if(row.state!=="failed")return {ok:false as const,code:"invalid_transition"};
 const cursor=JSON.parse(row.cursor) as Cursor;
 return run(db,actor,cursor.work,env,ai,now,true);
}
export async function settleRuleAICost(db:RulesConnection,actor:ReviewActor,input:unknown,env:Environment,now=new Date()):Promise<ReviewResult>{
 if(!isRulesOwner(actor,env))return {ok:false,code:"not_found"};
 const parsed=z.strictObject({jobId:z.uuid(),actualCostMicros:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}).safeParse(input);if(!parsed.success)return {ok:false,code:"validation"};
 return budgetTransaction(db,async()=>{
  const row=(await db.query<{state:string;lease_until:Date|null;settled_at:Date|null}>("SELECT j.state,j.lease_until,u.settled_at FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.id=$1 AND j.job_type LIKE 'rule_ai_%' FOR UPDATE OF j,u",[parsed.data.jobId])).rows[0];
  if(!row||row.settled_at||row.state==="succeeded"||(row.state==="leased"&&row.lease_until&&new Date(row.lease_until)>now))return {ok:false as const,code:"reservation_not_uncertain"};
  await db.query("UPDATE rule_usage SET actual_cost_micros=$2,settled_at=$3 WHERE job_id=$1",[parsed.data.jobId,parsed.data.actualCostMicros,now]);
  await db.query("UPDATE rule_jobs SET state='failed',lease_until=NULL,finished_at=$2 WHERE id=$1",[parsed.data.jobId,now]);
  return {ok:true as const};
 });
}
