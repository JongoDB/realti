import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { importStatePack } from "../../lib/state-rules/packs";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { hashText, type Rule } from "../../lib/state-rules/model";
import { AIError } from "../../lib/state-rules/ai-types";
function aiPack(){const pack=publicPack();const text="§537.11 Use of Standard Contract Forms; Unauthorized Practice of Law";const sourceText=text+"\n\nA second public paragraph for scoped review.";pack.sources[0].snapshots[0].text=sourceText;pack.sources[0].snapshots[0].hash=hashText(sourceText);pack.rules[0].citations[0].quote=text;pack.rules[0].citations[0].snapshotHash=hashText(sourceText);return pack;}
const actor={userId:actorId,email:"owner@example.invalid"};
const env={RULES_ADMIN_EMAIL:actor.email,RULES_LIVE_ENABLED:"true",RULES_AI_RETENTION_PATH:"anthropic_zdr",RULES_AI_RETENTION_VERIFIED:"true",ANTHROPIC_API_KEY:"synthetic-never-live",RULES_AI_MONTHLY_BUDGET_USD:"1"};
describe("docs/specs/state-rules.md: durable independent AI attempts and allowances",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();await importStatePack(aiPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");});
 afterEach(async()=>{await db?.close();});
 const target=()=>({requestId:crypto.randomUUID(),ruleId:publicPack().rules[0].ruleId,version:1,expectedRevision:1,budgetBucket:"monthly" as const});
 it("absent owner, key, verification and budget make zero calls and reservations",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai");
  for(const blocked of [{...env,RULES_LIVE_ENABLED:"false"},{...env,ANTHROPIC_API_KEY:""},{...env,RULES_AI_RETENTION_VERIFIED:"false"},{...env,RULES_AI_MONTHLY_BUDGET_USD:"0"}]){
   const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});
   expect(await checkRule(db,actor,target(),blocked,ai)).toMatchObject({ok:false,code:"disabled"});expect(ai.calls).toEqual([]);
  }
  expect((await db.query("SELECT * FROM rule_usage")).rows).toHaveLength(0);
 });
 it("reserves before I/O, bills all output including thinking, then a pass never confirms",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai");
  const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[],usage:{inputTokens:123,outputTokens:8192}});
  const check=ai.check.bind(ai); ai.check=async(...args)=>{const reservation=(await db.query<{reserved_cost_micros:number;reserved_input_tokens:number;settled_at:null}>("SELECT reserved_cost_micros,reserved_input_tokens,settled_at FROM rule_usage")).rows[0];expect(reservation.settled_at).toBe(null);expect(reservation.reserved_input_tokens).toBeLessThanOrEqual(8000);expect(reservation.reserved_cost_micros).toBe(reservation.reserved_input_tokens*4+8192*20);return check(...args);};
  const result=await checkRule(db,actor,target(),env,ai);
  expect(result).toMatchObject({ok:true,result:"pass"});expect(ai.calls).toHaveLength(1);
  expect((await db.query("SELECT actual_output_tokens,actual_cost_micros,settled_at IS NOT NULL AS settled FROM rule_usage")).rows).toEqual([{actual_output_tokens:8192,actual_cost_micros:164332,settled:true}]);
  expect((await db.query("SELECT status FROM rule_status_projection")).rows[0]).toEqual({status:"AI-drafted"});
 });
 it("timeout keeps the reservation, deduplicates a replay, and needs settlement before retry",async()=>{
  const {checkRule,retryRuleAI,settleRuleAICost}=await import("../../lib/state-rules/ai");
  const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});ai.check=async()=>{throw new AIError("timeout");};
  const input=target(); const failed=await checkRule(db,actor,input,env,ai);expect(failed).toMatchObject({ok:false,code:"timeout"});
  const job=(await db.query<{id:string}>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_check'")).rows[0];
  expect((await db.query("SELECT settled_at FROM rule_usage")).rows).toEqual([{settled_at:null}]);
  expect(await checkRule(db,actor,input,env,ai)).toMatchObject({ok:false,code:"already_attempted"});
  expect(await retryRuleAI(db,actor,{jobId:job.id},env,ai)).toMatchObject({ok:false,code:"billing_unsettled"});
  expect(await settleRuleAICost(db,actor,{jobId:job.id,actualCostMicros:0},env)).toMatchObject({ok:true});
 });
});

describe("docs/specs/state-rules.md: AI retry, budget, and privacy boundaries",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();await importStatePack(aiPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");});
 afterEach(async()=>{await db?.close();});
 const target=()=>({requestId:crypto.randomUUID(),ruleId:aiPack().rules[0].ruleId,version:1,expectedRevision:1,budgetBucket:"monthly" as const});
 it("an exhausted allowance and a non-owner never dispatch",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai"); const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});
  expect(await checkRule(db,actor,target(),{...env,RULES_AI_MONTHLY_BUDGET_USD:"0.01"},ai)).toMatchObject({ok:false,code:"budget_exhausted"});
  expect(await checkRule(db,{...actor,email:"someone@example.invalid"},target(),env,ai)).toMatchObject({ok:false,code:"not_found"});
  expect(ai.calls).toEqual([]);expect((await db.query("SELECT * FROM rule_usage")).rows).toEqual([]);
 });
 it("three explicit attempts reserve separately, and a new UUID cannot reset the cap",async()=>{
  const {checkRule,retryRuleAI,settleRuleAICost}=await import("../../lib/state-rules/ai");
  let calls=0;const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});ai.check=async()=>{calls++;throw new AIError("timeout");};
  await checkRule(db,actor,target(),env,ai);
  for(let attempt=1;attempt<=3;attempt++){
   const job=(await db.query<{id:string}>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_check' ORDER BY attempts DESC LIMIT 1")).rows[0];
   await settleRuleAICost(db,actor,{jobId:job.id,actualCostMicros:0},env);
   expect(await retryRuleAI(db,actor,{jobId:job.id},env,ai)).toMatchObject({ok:false,code:attempt<3?"timeout":"attempt_limit"});
  }
  expect(calls).toBe(3);expect((await db.query("SELECT * FROM rule_usage")).rows).toHaveLength(3);
  expect(await checkRule(db,actor,target(),env,ai)).toMatchObject({ok:false,code:"already_attempted"});
 });
 it("a privacy failure pauses other work across fresh adapter instances",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai");
  const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});ai.check=async()=>{throw new AIError("privacy_evidence");};
  expect(await checkRule(db,actor,target(),env,ai)).toMatchObject({ok:false,code:"privacy_evidence"});
  const fresh=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});
  expect(await checkRule(db,actor,target(),env,fresh)).toMatchObject({ok:false,code:"privacy_evidence"});expect(fresh.calls).toEqual([]);
 });
 it("a stale revision during an in-flight result cannot grant a passing check",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai");const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[]});const call=ai.check.bind(ai);
  ai.check=async(...args)=>{await db.query("UPDATE rule_status_projection SET revision=revision+1,status='needs-re-check'");return call(...args);};
  expect(await checkRule(db,actor,target(),env,ai)).toMatchObject({ok:false,code:"incomplete"});
  expect((await db.query("SELECT id FROM rule_checks WHERE result='pass'")).rows).toEqual([]);
  expect((await db.query("SELECT status FROM rule_status_projection")).rows[0]).toEqual({status:"needs-re-check"});
 });
});

describe("docs/specs/state-rules.md: one-rule draft to reviewed import",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();await importStatePack(aiPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");});
 afterEach(async()=>{await db?.close();});
 it("exports only a fresh independent pass, loads without authority, and requires explicit owner confirmation",async()=>{
  const {draftRule,checkRule}=await import("../../lib/state-rules/ai");
  const {exportRuleCandidate,confirmRule}=await import("../../lib/state-rules/review");
  const rule:Rule={...aiPack().rules[0],version:2,appliesWhen:{eq:["home.state","TX"]}};
  rule.citations[0].locator={section:"paragraphs 1-1",page:null};
  const candidate=structuredClone(rule);const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate,result:"pass",findings:[]});
  const brief={ruleId:rule.ruleId,version:2,state:"TX",topic:rule.topic,phase:rule.phase,askRole:rule.askRole,effectKind:rule.effect.kind,facts:[]};
  const drafted=await draftRule(db,actor,{requestId:crypto.randomUUID(),brief,selections:[{sourceId:rule.citations[0].sourceId,snapshotHash:rule.citations[0].snapshotHash,firstParagraph:1,lastParagraph:1}],budgetBucket:"monthly"},env,ai);
  expect(drafted).toMatchObject({ok:true,result:"drafted"});if(!drafted.ok||!drafted.itemId)throw new Error("missing candidate");
  expect((await db.query("SELECT version FROM state_rule_versions ORDER BY version")).rows).toEqual([{version:1}]);
  expect(await exportRuleCandidate(db,actor,{itemId:drafted.itemId,expectedRevision:1,release:2},env)).toMatchObject({ok:false,code:"check_not_passed"});
  expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),itemId:drafted.itemId,expectedRevision:1,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:true,result:"pass"});
  expect(ai.calls.map(c=>c.stage)).toEqual(["draft","check"]);
  // Real SDK payload privacy and its mutation proof live in ai-service-adapter.test.ts.
  const exported=await exportRuleCandidate(db,actor,{itemId:drafted.itemId,expectedRevision:1,release:2},env);expect(exported.ok).toBe(true);if(!exported.ok)throw new Error(exported.code);
  expect(exported.pack.rules[0].status).toBe("AI-drafted");
  await importStatePack(exported.pack,{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});
  expect((await db.query("SELECT status FROM rule_status_projection WHERE version=2")).rows[0]).toEqual({status:"AI-drafted"});
  expect(await confirmRule(db,actor,{ruleId:rule.ruleId,version:2,expectedRevision:1,basis:"Reviewed condition, effect and public evidence."},env)).toMatchObject({ok:true,revision:2});
  expect((await db.query("SELECT status FROM rule_status_projection WHERE version=2")).rows[0]).toEqual({status:"Confirmed"});
 });
});

async function firstPADraft(db:PGlite){
 const {draftRule}=await import("../../lib/state-rules/ai");
 const candidate=structuredClone(aiPack().rules[0]);candidate.ruleId="PA.public.review";candidate.scope.state="PA";candidate.appliesWhen={eq:["home.state","PA"]};candidate.citations[0].locator={section:"paragraphs 1-1",page:null};
 const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate,result:"pass",findings:[]});
 const both={...env,RULES_AI_INITIAL_BUDGET_USD:"1"};
 const brief={ruleId:candidate.ruleId,version:1,state:"PA",topic:candidate.topic,phase:candidate.phase,askRole:candidate.askRole,effectKind:candidate.effect.kind,facts:[]};
 const result=await draftRule(db,actor,{requestId:crypto.randomUUID(),brief,selections:[{sourceId:candidate.citations[0].sourceId,snapshotHash:candidate.citations[0].snapshotHash,firstParagraph:1,lastParagraph:1}],budgetBucket:"initial"},both,ai);
 if(!result.ok||!result.itemId)throw new Error("initial draft failed: "+JSON.stringify(result));return {itemId:result.itemId,ai,both,candidate};
}
describe("docs/specs/state-rules.md: review fixes preserve stage and allowance boundaries",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();await importStatePack(aiPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");});
 afterEach(async()=>{await db?.close();});
 it.each([['initial','monthly'],['monthly','initial']] as const)("cannot buy a fourth check by switching %s to %s",async(from,to)=>{
  const {checkRule,retryRuleAI,settleRuleAICost}=await import("../../lib/state-rules/ai");const {itemId,ai,both}=await firstPADraft(db);let calls=0;ai.check=async()=>{calls++;throw new AIError("timeout");};
  const input={requestId:crypto.randomUUID(),itemId,expectedRevision:1,budgetBucket:from};await checkRule(db,actor,input,both,ai);
  for(let n=1;n<3;n++){const job=(await db.query<{id:string}>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_check' ORDER BY attempts DESC LIMIT 1")).rows[0];await settleRuleAICost(db,actor,{jobId:job.id,actualCostMicros:0},both);await retryRuleAI(db,actor,{jobId:job.id},both,ai);}
  const latest=(await db.query<{id:string}>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_check' ORDER BY attempts DESC LIMIT 1")).rows[0];await settleRuleAICost(db,actor,{jobId:latest.id,actualCostMicros:0},both);
  expect(calls).toBe(3);expect(await checkRule(db,actor,{...input,requestId:crypto.randomUUID(),budgetBucket:to},both,ai)).toMatchObject({ok:false,code:from==="initial"?"attempt_limit":"already_attempted"});expect(calls).toBe(3);
 });
 it("an edited first-generation candidate uses monthly, never the initial drafting allowance",async()=>{
  const {checkRule}=await import("../../lib/state-rules/ai");const {editRuleCandidate}=await import("../../lib/state-rules/review");const {itemId,ai,both,candidate}=await firstPADraft(db);
  expect(await editRuleCandidate(db,actor,{itemId,expectedRevision:1,candidate:{...candidate,statement:"Ask your agent to review this public explanation."}},both)).toMatchObject({ok:true,revision:2});
  expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),itemId,expectedRevision:2,budgetBucket:"initial"},both,ai)).toMatchObject({ok:false,code:"allowance_scope"});expect(ai.calls.map(c=>c.stage)).toEqual(["draft"]);
 });
 it("a later redraft of the same first-generation rule cannot spend the initial allowance",async()=>{
  const {draftRule}=await import("../../lib/state-rules/ai");const {both,candidate}=await firstPADraft(db);
  candidate.citations[0].locator={section:"paragraphs 1-2",page:null};const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate,result:"pass",findings:[]});
  const brief={ruleId:candidate.ruleId,version:1,state:"PA",topic:candidate.topic,phase:candidate.phase,askRole:candidate.askRole,effectKind:candidate.effect.kind,facts:[]};
  expect(await draftRule(db,actor,{requestId:crypto.randomUUID(),brief,selections:[{sourceId:candidate.citations[0].sourceId,snapshotHash:candidate.citations[0].snapshotHash,firstParagraph:1,lastParagraph:2}],budgetBucket:"initial"},both,ai)).toMatchObject({ok:false,code:"allowance_scope"});expect(ai.calls).toEqual([]);
 });
 it("an in-flight initial draft owns its stable rule purpose before a candidate exists",async()=>{
  const {draftRule}=await import("../../lib/state-rules/ai");const candidate=structuredClone(aiPack().rules[0]);candidate.ruleId="PA.public.review";candidate.scope.state="PA";candidate.appliesWhen={eq:["home.state","PA"]};candidate.citations[0].locator={section:"paragraphs 1-1",page:null};
  const both={...env,RULES_AI_INITIAL_BUDGET_USD:"1"};const brief={ruleId:candidate.ruleId,version:1,state:"PA",topic:candidate.topic,phase:candidate.phase,askRole:candidate.askRole,effectKind:candidate.effect.kind,facts:[]};
  const input=(lastParagraph:number)=>({requestId:crypto.randomUUID(),brief,selections:[{sourceId:candidate.citations[0].sourceId,snapshotHash:candidate.citations[0].snapshotHash,firstParagraph:1,lastParagraph}],budgetBucket:"initial" as const});
  let release!:()=>void,started!:()=>void;const held=new Promise<void>(r=>{release=r;}),entered=new Promise<void>(r=>{started=r;});
  const firstAI=new MemoryRuleAI({path:"anthropic_zdr",candidate,result:"pass",findings:[]});const original=firstAI.draft.bind(firstAI);firstAI.draft=async(...args)=>{started();await held;return original(...args);};
  const first=draftRule(db,actor,input(1),both,firstAI);await entered;
  const next=structuredClone(candidate);next.citations[0].locator.section="paragraphs 1-2";const secondAI=new MemoryRuleAI({path:"anthropic_zdr",candidate:next,result:"pass",findings:[]});
  let second;try{second=await draftRule(db,actor,input(2),both,secondAI);}finally{release();await first;}
  expect(second).toMatchObject({ok:false,code:"allowance_scope"});expect(secondAI.calls).toEqual([]);
 });
 it("a late result reconciles known billing after another request expires its lease",async()=>{
  const {checkRule,retryRuleAI}=await import("../../lib/state-rules/ai");const ai=new MemoryRuleAI({path:"anthropic_zdr",candidate:aiPack().rules[0],result:"pass",findings:[],usage:{inputTokens:10,outputTokens:10}});const check=ai.check.bind(ai);
  ai.check=async(...args)=>{await db.query("UPDATE rule_jobs SET state='uncertain',error_code='lease_expired',lease_until=NULL WHERE job_type='rule_ai_check' AND state='leased'");return check(...args);};
  expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),ruleId:aiPack().rules[0].ruleId,version:1,expectedRevision:1,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:false,code:"incomplete"});
  const row=(await db.query<{id:string;state:string;actual_cost_micros:number}>("SELECT j.id,j.state,u.actual_cost_micros FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE job_type='rule_ai_check'")).rows[0];expect(row).toMatchObject({state:"failed",actual_cost_micros:240});
  expect((await db.query("SELECT id FROM rule_checks WHERE result='pass'")).rows).toEqual([]);
  expect(await retryRuleAI(db,actor,{jobId:row.id},env,ai)).toMatchObject({ok:false,code:"incomplete"});
 });
});
