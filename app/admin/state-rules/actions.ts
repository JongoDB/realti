"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ingestPublicSource, registerPublicSource, settlePublicReservation, requireRulesAdmin, requireRulesOrigin } from "@/lib/state-rules/admin";
import { IngestionError } from "@/lib/state-rules/source-types";
export type RulesActionResult = {ok:true;kind:"registered"|"ingested"|"settled"}|{ok:false;code:string;field?:string};
function failure(error:unknown): RulesActionResult {
  if(error instanceof z.ZodError) return {ok:false,code:"validation",field:String(error.issues[0]?.path[0] ?? "canonicalUrl")};
  if(error instanceof IngestionError) return {ok:false,code:error.code};
  if(typeof error==="object" && error && "code" in error && error.code==="23505") return {ok:false,code:"duplicate_source"};
  return {ok:false,code:"ingestion_failed"};
}
export async function registerSourceAction(_previous:RulesActionResult|null,form:FormData): Promise<RulesActionResult> {
  await requireRulesAdmin();await requireRulesOrigin();
  try {
    await registerPublicSource({sourceId:form.get("sourceId"),canonicalUrl:form.get("canonicalUrl"),publisher:form.get("publisher"),permissionNotes:form.get("permissionNotes"),rights:form.get("rights"),maxPdfPages:form.get("maxPdfPages")===""?null:Number(form.get("maxPdfPages")),intervalDays:Number(form.get("intervalDays"))});
  } catch(error) {return failure(error);}
  revalidatePath("/admin/state-rules");return {ok:true,kind:"registered"};
}
export async function ingestSourceAction(_previous:RulesActionResult|null,form:FormData):Promise<RulesActionResult> {
  await requireRulesAdmin();await requireRulesOrigin();
  try {
    const result=await ingestPublicSource({sourceId:form.get("sourceId"),requestId:form.get("requestId"),expectedLastAttemptAt:form.get("expectedLastAttemptAt") || null});
    revalidatePath("/admin/state-rules");
    return result.status==="success" ? {ok:true,kind:"ingested"}:{ok:false,code:result.code ?? "ingestion_failed"};
  } catch(error) {return failure(error);}
}

export async function settleReservationAction(_previous:RulesActionResult|null,form:FormData):Promise<RulesActionResult>{
  await requireRulesAdmin();await requireRulesOrigin();
  try{await settlePublicReservation({jobId:form.get("jobId"),credits:form.get("credits")===""?NaN:Number(form.get("credits"))});}
  catch(error){return failure(error);}
  revalidatePath("/admin/state-rules");return {ok:true,kind:"settled"};
}
