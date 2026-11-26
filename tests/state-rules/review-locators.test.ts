import {describe,it,expect} from "vitest";
import {publicPack} from "./storage-fixtures";
import {hashText} from "../../lib/state-rules/model";
import {evidenceForRule,validateRuleDateEvidence} from "../../lib/state-rules/review-evidence";
import type {RulesConnection} from "../../lib/state-rules/persistence";
function fixture(text:string,pageMap:unknown){
 const pack=publicPack(),source=pack.sources[0],url=new URL(source.url),now=new Date();
 const row={source_id:source.sourceId,canonical_url:source.url,publisher:source.publisher,permission_notes:source.permissionNotes,rights:source.rights,allowed_host:url.host,allowed_path:url.pathname,max_pdf_pages:null,interval_days:7,health:"healthy",last_success_at:now,next_due_at:new Date(+now+86400000),normalized_text:text,final_url:source.url,fetched_at:now,page_map:pageMap};
 const db:RulesConnection={async query<T>(sql:string){return {rows:(sql.includes("FROM rule_sources")?[row]:[{snapshot_hash:hashText(text)}]) as T[]};}};
 const rule=pack.rules[0];rule.citations=[{sourceId:source.sourceId,snapshotHash:hashText(text),quote:"Exact quote.",locator:{section:"example",page:1}}];return {db,rule};
}
describe("docs/specs/state-rules.md: physical quote locators",()=>{
 it("rejects a quote present only on another physical page",async()=>{
  const text="Other evidence.\n\nExact quote.";const {db,rule}=fixture(text,[{page:1,start:0,end:15},{page:2,start:17,end:text.length}]);
  expect(await evidenceForRule(db,rule)).toMatchObject({ok:false,code:"quote_invalid"});
  rule.citations[0].locator.page=2;expect(await evidenceForRule(db,rule)).toMatchObject({ok:true});
 });
 it("finds the occurrence inside the claimed page when a quote repeats",async()=>{
  const text="Exact quote.\n\nExact quote.";const {db,rule}=fixture(text,[{page:1,start:0,end:12},{page:2,start:14,end:text.length}]);rule.citations[0].locator.page=2;
  expect(await evidenceForRule(db,rule)).toMatchObject({ok:true});
 });
 it("keeps reviewed legacy page-number maps compatible without inventing physical offsets",async()=>{
  const {db,rule}=fixture("Exact quote.",[1]);expect(await evidenceForRule(db,rule)).toMatchObject({ok:true});
 });
 it("does not treat a numeric identifier containing a longer day as an effective date",()=>{
  expect(validateRuleDateEvidence({...publicPack().rules[0],effectiveFrom:"2027-01-01"},["Record 2027-01-010."])).toBe(false);
 });
});
