"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRulesAdmin, requireRulesOrigin } from "@/lib/state-rules/admin";
import { reviewRuleCommand, type ReviewOperation } from "@/lib/state-rules/review-admin";
import { ruleDraftBriefSchema } from "@/lib/state-rules/ai-wire";
import { usdToMicros } from "@/lib/state-rules/ai-types";
import { ruleSchema } from "@/lib/state-rules/model";

export type ReviewActionResult={ok:true;operation:ReviewOperation;download?:{filename:string;json:string}}|{ok:false;code:string;field?:string};
const integer=z.number().int().min(1).max(2147483647);
const revision=z.number().int().min(1).max(2147483647);
const ruleId=z.string().regex(/^[A-Za-z0-9._-]{1,200}$/);
const reason=z.string().trim().min(1).max(2000);
const itemTarget={itemId:z.uuid(),expectedRevision:revision};
const ruleTarget={ruleId,version:integer,expectedRevision:revision};
const allowance=z.enum(["initial","monthly"]);
const selections=z.array(z.strictObject({sourceId:ruleId,snapshotHash:z.string().regex(/^[a-f0-9]{64}$/),firstParagraph:integer,lastParagraph:integer}).refine(value=>value.lastParagraph>=value.firstParagraph)).min(1).max(20);
function number(form:FormData,key:string) {const raw=form.get(key);return typeof raw==="string"&&raw.trim()!==""?Number(raw):NaN;}
function parseJson(form:FormData,key:string):unknown {const raw=form.get(key);if(typeof raw!=="string"||raw.length>200000)throw new z.ZodError([{code:"custom",path:[key],message:"invalid"}]);try{return JSON.parse(raw);}catch{throw new z.ZodError([{code:"custom",path:[key],message:"invalid"}]);}}
function inputFor(operation:ReviewOperation,form:FormData):unknown {
  const item={itemId:form.get("itemId"),expectedRevision:number(form,"expectedRevision")};
  const rule={ruleId:form.get("ruleId"),version:number(form,"version"),expectedRevision:number(form,"expectedRevision")};
  switch(operation) {
    case "close-initial":return z.strictObject({state:z.enum(["PA","MD","NC"]),reason}).parse({state:form.get("state"),reason:form.get("reason")});
    case "retry":return z.strictObject({jobId:z.uuid()}).parse({jobId:form.get("jobId")});
    case "settle":{
      const usd=z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/).parse(form.get("actualCostUsd"));
      return z.strictObject({jobId:z.uuid(),actualCostMicros:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)}).parse({jobId:form.get("jobId"),actualCostMicros:usdToMicros(usd)});
    }
    case "confirm":return z.strictObject({...ruleTarget,basis:reason}).parse({...rule,basis:form.get("basis")});
    case "status":return z.strictObject({...ruleTarget,action:z.enum(["needs-re-check","restore-draft","retire"]),reason,replacementRuleId:ruleId.optional()}).parse({...rule,action:form.get("action"),reason:form.get("reason"),...(form.get("replacementRuleId")?{replacementRuleId:form.get("replacementRuleId")}: {})});
    case "edit":return z.strictObject({...itemTarget,candidate:ruleSchema}).parse({...item,candidate:parseJson(form,"candidate")});
    case "resolve":return z.strictObject({...itemTarget,disposition:z.enum(["resolved","dismissed"]),reason}).parse({...item,disposition:form.get("disposition"),reason:form.get("reason")});
    case "export":return z.strictObject({...itemTarget,release:integer}).parse({...item,release:number(form,"release")});
    case "draft":{
      const brief=ruleDraftBriefSchema.parse({ruleId:form.get("ruleId"),version:number(form,"version"),state:form.get("state"),topic:form.get("topic"),phase:form.get("phase"),askRole:form.get("askRole"),effectKind:form.get("effectKind"),facts:parseJson(form,"facts")});
      return z.strictObject({requestId:z.uuid(),brief:ruleDraftBriefSchema,selections,budgetBucket:allowance}).parse({requestId:form.get("requestId"),brief,selections:parseJson(form,"selections"),budgetBucket:form.get("budgetBucket")});
    }
    case "check":{
      const request={requestId:z.uuid(),budgetBucket:allowance};
      return form.get("itemId")?z.strictObject({...itemTarget,...request}).parse({...item,requestId:form.get("requestId"),budgetBucket:form.get("budgetBucket")}):z.strictObject({...ruleTarget,...request}).parse({...rule,requestId:form.get("requestId"),budgetBucket:form.get("budgetBucket")});
    }
  }
}
export async function ruleReviewAction(_previous:ReviewActionResult|null,form:FormData):Promise<ReviewActionResult> {
  await requireRulesAdmin();await requireRulesOrigin();
  try {
    const operation=z.enum(["confirm","status","edit","resolve","export","draft","check","retry","settle","close-initial"]).parse(form.get("operation"));
    const input=inputFor(operation,form);
    const result=await reviewRuleCommand(operation,input);
    if(!result.ok)return {ok:false,code:result.code};
    revalidatePath("/admin/state-rules");
    if(result.pack&&result.summary)return {ok:true,operation,download:{filename:`${result.pack.state}-${result.pack.release}-review.json`,json:JSON.stringify({pack:result.pack,summary:result.summary},null,2)}};
    return {ok:true,operation};
  } catch(error) {
    if(error instanceof z.ZodError)return {ok:false,code:"validation",field:String(error.issues[0]?.path[0] ?? "")};
    return {ok:false,code:"review_failed"};
  }
}
