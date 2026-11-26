import {afterEach,beforeEach,describe,it,expect} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {actorId,publicPack,resetStorage} from "./storage-fixtures";
import {importStatePack} from "../../lib/state-rules/packs";
import {evidenceForRule} from "../../lib/state-rules/review-evidence";
import {ruleContentHash} from "../../lib/state-rules/model";
import {exportRuleCandidate,resolveRuleReviewItem,confirmRule,setRuleStatus} from "../../lib/state-rules/review";
const actor={userId:actorId,email:"owner@example.invalid"},env={RULES_ADMIN_EMAIL:actor.email},now=new Date("2026-11-25T12:00:00Z");
describe("docs/specs/state-rules.md: operational failures and new check fences",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();await importStatePack(publicPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2",[now,new Date(+now+86400000)]);for(const s of publicPack().sources)await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES($1,$2,$3,$3,'success','allowed')",[s.sourceId,s.snapshots[0].hash,now]);});
 afterEach(async()=>{await db?.close();});
 async function pass(version=2,checkedAt=now){const pack=publicPack(),rule={...pack.rules[0],version},context={schemaVersion:1 as const,state:pack.state,facts:pack.facts,calendars:pack.calendars,countyTimeZones:pack.countyTimeZones};const evidence=await evidenceForRule(db,rule,context,now);if(!evidence.ok)throw new Error(evidence.code);await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,checked_at) VALUES($1,$2,'check',$3,$4,'pass',$5)",[rule.ruleId,version,ruleContentHash(rule),evidence.evidenceHash,checkedAt]);return {rule,context};}
 it.each(["timeout","input_bound","budget_exhausted","provider_denied","provider_unavailable"])("a %s operational item never blocks a fresh passing candidate export",async(cause)=>{
  const {rule,context}=await pass();const id=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,2,'candidate','candidate',$2,$3,$4) RETURNING id",[rule.ruleId,JSON.stringify(rule),JSON.stringify(context),ruleContentHash(rule)])).rows[0].id;
  await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,context,findings) VALUES($1,2,$2,'operation','{\"kind\":\"operational\"}','[{\"field\":\"ai\",\"finding\":\"failure\",\"spans\":[]}]')",[rule.ruleId,cause]);
  expect(await exportRuleCandidate(db,actor,{itemId:id,expectedRevision:1,release:2},env,now)).toMatchObject({ok:true});
 });
 it("the owner can dismiss an operational failure with a reason before any candidate exists",async()=>{
  const id=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,findings) VALUES('PA.new',1,'timeout','timeout','[{\"field\":\"ai\",\"finding\":\"timeout\",\"spans\":[]}]') RETURNING id")).rows[0].id;
  expect(await resolveRuleReviewItem(db,actor,{itemId:id,expectedRevision:1,disposition:"dismissed",reason:"Stopped this failed attempt."},env,now)).toMatchObject({ok:true});
 });
 it("resolves separate content findings one at a time after a new pass while publication waits for all dispositions",async()=>{
  const {rule,context}=await pass();const root=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,2,'candidate','root',$2,$3,$4) RETURNING id",[rule.ruleId,JSON.stringify(rule),JSON.stringify(context),ruleContentHash(rule)])).rows[0].id;
  const findings:string[]=[];for(const label of ["First older claim.","Second older claim."]){const old={...rule,statement:label};findings.push((await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash,findings) VALUES($1,2,'checker',$2,$3,$4,$5,'[{\"field\":\"statement\",\"finding\":\"mismatch\",\"spans\":[]}]') RETURNING id",[rule.ruleId,label,JSON.stringify(old),JSON.stringify({candidateItemId:root}),ruleContentHash(old)])).rows[0].id);}
  expect(await resolveRuleReviewItem(db,actor,{itemId:findings[0],expectedRevision:1,disposition:"resolved",reason:"Reviewed the revised content and fresh independent pass."},env,now)).toMatchObject({ok:true});
  expect(await exportRuleCandidate(db,actor,{itemId:root,expectedRevision:1,release:2},env,now)).toMatchObject({ok:false,code:"unresolved_finding"});
  expect(await resolveRuleReviewItem(db,actor,{itemId:findings[1],expectedRevision:1,disposition:"resolved",reason:"Separately reviewed the second finding against that pass."},env,now)).toMatchObject({ok:true});
  expect(await exportRuleCandidate(db,actor,{itemId:root,expectedRevision:1,release:2},env,now)).toMatchObject({ok:true});
 });
 it("a needs-re-check event invalidates the old pass even when content and source hashes match",async()=>{
  const {rule}=await pass(1,new Date(+now-1000));expect(await setRuleStatus(db,actor,{ruleId:rule.ruleId,version:1,expectedRevision:1,action:"needs-re-check",reason:"Owner requires a new independent review."},env,now)).toMatchObject({ok:true,revision:2});
  expect(await confirmRule(db,actor,{ruleId:rule.ruleId,version:1,expectedRevision:2,basis:"Review current evidence."},env,new Date(+now+1))).toMatchObject({ok:false,code:"stale_check"});
  await pass(1,new Date(+now+2));expect(await confirmRule(db,actor,{ruleId:rule.ruleId,version:1,expectedRevision:2,basis:"New independent pass reviewed."},env,new Date(+now+3))).toMatchObject({ok:true});
 });
});
