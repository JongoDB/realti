import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {RuleReviewOverview,RuleReviewItemView} from "../../lib/state-rules/review-types";
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
const baseItem=(id:string,createdAt:string,state:RuleReviewItemView["state"]="pending"):RuleReviewItemView=>({id,createdAt,state,ruleId:"PA.public.review",version:1,kind:"check",cause:"checker_mismatch",revision:2,candidate:null,context:null,currentRule:null,contentHash:null,evidenceHash:null,findings:[{field:"statement",finding:"Claim exceeds permitted quote",spans:[]}],updatedAt:createdAt,dispositionReason:null,citations:[{sourceId:"public",snapshotHash:"abc",sourceUrl:"https://agency.example.gov/public",publisher:"Public agency",quote:"Permitted public quote",locator:{section:"§ 1",page:null},retrievedAt:createdAt,current:true}],checks:[],history:[],affectedVersions:2,affectedSteps:3,sourceDiffs:[]});
const overview=():RuleReviewOverview=>({rules:[],queue:[baseItem("newer","2026-11-24T12:00:00Z"),baseItem("resolved","2026-11-20T12:00:00Z","resolved"),baseItem("oldest","2026-11-21T12:00:00Z")],corrections:[],budgets:{initial:{capMicros:0,usedMicros:0},monthly:{capMicros:0,usedMicros:0,period:"2026-11"}},live:{enabled:false,path:null,disabledReasons:["live_disabled","gateway_mapping_unverified"]},sources:[],jobs:[]});
describe("docs/specs/state-rules.md · RLT-38 owner review UI",()=>{
 it("shows unresolved oldest first, evidence, affected counts and disabled AI explanation",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view:overview(),filters:{},detail:baseItem("oldest","2026-11-21T12:00:00Z")}));
  expect(html.indexOf('id="review-oldest"')).toBeLessThan(html.indexOf('id="review-newer"'));
  expect(html.indexOf('id="review-newer"')).toBeLessThan(html.indexOf('id="review-resolved"'));
  for(const text of ["Rule review queue","Permitted public quote","§ 1","Affected Steps","3","Claim exceeds permitted quote","Gateway","Live AI is off"])expect(html).toContain(text);
  expect(html).not.toContain('name="import"');expect(html).not.toContain('name="submitter"');expect(html).not.toContain('name="prompt"');
 });
 it("filters state, cause and disposition and makes the empty result explicit",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view:overview(),filters:{state:"NC",cause:"checker_mismatch",status:"pending"}}));
  expect(html).toContain("No review items match these filters.");expect(html).not.toContain('id="review-oldest"');
 });
 it("shows structured existing corrections and their submitter role with disposition forms",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const view=overview();
  view.corrections=[{id:"correction-fixture",ruleId:"PA.public.review",version:1,submitterRole:"attorney",category:"deadline",field:"effect.offset",suggestedValue:5,sourceId:null,locator:null,state:"pending",revision:3,createdAt:"2026-11-21T12:00:00Z",dispositionReason:null}];
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view,filters:{}}));
  expect(html).toContain('name="itemId" value="correction-fixture"');expect(html).toContain("attorney");
 });
 it("keeps manual disposition and candidate editing usable without live keys",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view:overview(),filters:{},detail:baseItem("oldest","2026-11-21T12:00:00Z")}));
  expect(html).toContain("Resolve item");expect(html).toContain("Dismiss item");expect(html).toContain('name="expectedRevision" value="2"');
  expect(html).toContain("Only permitted public source evidence");
 });
 it("explains an ambiguous source quote in its operational card without publication or billing claims",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const view=overview();
  const detail:RuleReviewItemView={...baseItem("ambiguous","2026-11-21T12:00:00Z"),kind:"operational",cause:"ambiguous_quote",findings:[{field:"ai",finding:"ambiguous_quote",spans:[]}]};view.queue=[detail];
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view,filters:{}}));
  expect(html).toContain("This quote appears more than once in the source. Lengthen the quote or cite paragraphs.");
 });

});
