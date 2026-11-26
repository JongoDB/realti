import {describe,it,expect} from "vitest";
import {actorId,publicPack,resetStorage} from "./storage-fixtures";
import {importStatePack} from "../../lib/state-rules/packs";
import {ruleReviewOverview} from "../../lib/state-rules/review-queue";
describe("docs/specs/state-rules.md: correction role only",()=>{
 it("the overview includes the submitter role and no submitter identity",async()=>{
  const db=await resetStorage();try{
   await importStatePack(publicPack(),{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});
   await db.query("UPDATE public.\"user\" SET name='PrivateSubmitterNameCanary' WHERE id=$1",[actorId]);
   await db.query("INSERT INTO rule_corrections(rule_id,version,submitter_id,submitter_role,category,field) VALUES('TX.forms.review',1,$1,'agent','wording','statement')",[actorId]);
   const view=await ruleReviewOverview(db,{userId:actorId,email:"owner@example.invalid"},{RULES_ADMIN_EMAIL:"owner@example.invalid"});
   expect(view.corrections[0]).toMatchObject({submitterRole:"agent"});expect(view.corrections[0]).not.toHaveProperty("submitter");
   expect(JSON.stringify(view.corrections)).not.toContain("PrivateSubmitterNameCanary");expect(JSON.stringify(view.corrections)).not.toContain(actorId);
  }finally{await db.close();}
 });
});
