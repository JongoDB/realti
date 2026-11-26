import "server-only";
import { z } from "zod";
import type { StatePack } from "./model";
import type { ReviewResult, RuleReviewQuery } from "./review-types";
import { requireRulesAdmin, requireRulesOrigin, withDb } from "./admin";
import { confirmRule, setRuleStatus, editRuleCandidate, resolveRuleReviewItem, exportRuleCandidate, ruleReviewOverview, ruleReviewItem, ruleReviewRule, ruleReviewSource } from "./review";
import { draftRule, checkRule, retryRuleAI, settleRuleAICost, closeInitialDrafting } from "./ai";
import { createLiveRuleAI } from "./providers/ai-gateway";

export type ReviewOperation="confirm"|"status"|"edit"|"resolve"|"export"|"draft"|"check"|"retry"|"settle"|"close-initial";

export async function rulesReviewOverview(query?: RuleReviewQuery) {
  const session=await requireRulesAdmin();
  return withDb(db=>ruleReviewOverview(db,{userId:session.user.id,email:session.user.email},process.env, new Date(), query));
}
export async function rulesReviewItem(itemId: string) {
  const session=await requireRulesAdmin();
  return withDb(db=>ruleReviewItem(db,{userId:session.user.id,email:session.user.email},itemId,process.env));
}
export async function rulesReviewRule(target: { ruleId: string; version: number }) {
  const session=await requireRulesAdmin();
  return withDb(db=>ruleReviewRule(db,{userId:session.user.id,email:session.user.email},target,process.env));
}
export async function rulesReviewSource(target: { sourceId: string; snapshotHash: string }) {
  const session=await requireRulesAdmin();
  return withDb(db=>ruleReviewSource(db,{userId:session.user.id,email:session.user.email},target,process.env));
}

// This server-only boundary never trusts an actor from a posted form. Core commands
// independently recheck the owner, revision and full domain input before writing.
export async function reviewRuleCommand(operation:ReviewOperation,input:unknown):Promise<ReviewResult<{itemId?:string;ruleId?:string;version?:number;revision?:number;pack?:StatePack;summary?:object}>> {
  const session=await requireRulesAdmin();
  await requireRulesOrigin();
  const actor={userId:session.user.id,email:session.user.email};
  const env=process.env;
  return withDb(async db=>{
    switch(operation) {
      case "close-initial":return closeInitialDrafting(db,actor,input as Parameters<typeof closeInitialDrafting>[2],env);
      case "settle":return settleRuleAICost(db,actor,input as Parameters<typeof settleRuleAICost>[2],env);
      case "retry":{
        const {jobId}=z.strictObject({jobId:z.uuid()}).parse(input);
        const {rows}=await db.query<{budget_bucket:string}>("SELECT budget_bucket FROM rule_usage WHERE job_id=$1 LIMIT 1",[jobId]);
        const bucket=z.enum(["initial","monthly"]).safeParse(rows[0]?.budget_bucket);
        if(!bucket.success)return {ok:false as const,code:"not_found"};
        return retryRuleAI(db,actor,{jobId},env,createLiveRuleAI(env,bucket.data));
      }
      case "confirm":return confirmRule(db,actor,input as Parameters<typeof confirmRule>[2],env);
      case "status":return setRuleStatus(db,actor,input as Parameters<typeof setRuleStatus>[2],env);
      case "edit":return editRuleCandidate(db,actor,input as Parameters<typeof editRuleCandidate>[2],env);
      case "resolve":return resolveRuleReviewItem(db,actor,input as Parameters<typeof resolveRuleReviewItem>[2],env);
      case "export":return exportRuleCandidate(db,actor,input as Parameters<typeof exportRuleCandidate>[2],env);
      case "draft":{
        const value=input as Parameters<typeof draftRule>[2];
        return draftRule(db,actor,value,env,createLiveRuleAI(env,z.object({budgetBucket:z.enum(["initial","monthly"])}).parse(value).budgetBucket));
      }
      case "check":{
        const value=input as Parameters<typeof checkRule>[2];
        return checkRule(db,actor,value,env,createLiveRuleAI(env,z.object({budgetBucket:z.enum(["initial","monthly"])}).parse(value).budgetBucket));
      }
    }
  });
}
