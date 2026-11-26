import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it,vi} from "vitest";
import type {RuleReviewOverview,RuleReviewItemView} from "../../lib/state-rules/review-types";
import {elements,textContent} from "../helpers/html";
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
const overview=():RuleReviewOverview=>({rules:[],queue:[],corrections:[],budgets:{initial:{capMicros:0,usedMicros:0},monthly:{capMicros:0,usedMicros:0,period:'2026-11'}},live:{enabled:false,path:null,disabledReasons:[]},sources:[],jobs:[]});
describe("docs/specs/state-rules.md · RLT-38 explicit initial-drafting closure UI",()=>{
 it("offers a reasoned manual close action for PA, MD and NC even when AI is off",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view:overview(),filters:{}}));
  const forms=elements(html,'form').filter(form=>form.html.includes('name="operation" value="close-initial"'));
  expect(forms).toHaveLength(3);
  for(const state of ['PA','MD','NC']){const form=forms.find(form=>form.html.includes(`name="state" value="${state}"`));expect(form).toBeDefined();expect(form!.html).toContain('name="reason"');expect(elements(form!.html,'button')[0].attrs).not.toHaveProperty('aria-disabled');}
  expect(textContent(html)).toContain('Closing initial drafting is permanent');
 });
 it("shows terminal closed states and offers no reopen or repeated close control",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const view=overview();view.budgets.initial={...view.budgets.initial,closedStates:['PA']};
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view,filters:{}}));
  const closeForms=elements(html,'form').filter(form=>form.html.includes('name="operation" value="close-initial"'));
  expect(closeForms).toHaveLength(2);expect(closeForms.every(form=>!form.html.includes('name="state" value="PA"'))).toBe(true);expect(textContent(html)).toContain('PA: initial drafting closed');
 });
 it("renders a deidentified correction with no retained role as not on file",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const view=overview();
  view.corrections=[{id:'erased',ruleId:'PA.notice',version:1,submitterRole:null,category:'wording',field:null,suggestedValue:null,sourceId:null,locator:null,state:'dismissed',revision:2,createdAt:'2026-11-21T12:00:00Z',dispositionReason:null}];
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view,filters:{}}));expect(html).toContain('Submitter role</dt><dd>Not on file</dd>');
 });
 it("explains the disabled Gateway mapping reason without falling back to a generic error",async()=>{
  const {ruleReviewError}=await import("../../lib/copy/state-rules");expect(ruleReviewError('evidence_mapping_unverified')).toContain('evidence mapping is not yet verified');
 });
 it("offers only dismissal for a candidate-free operational failure",async()=>{
  const {RuleReviewPanel}=await import("../../app/admin/state-rules/review-panel");const view=overview();
  const detail:RuleReviewItemView={id:'timed-out',ruleId:'PA.notice',version:1,state:'pending',kind:'operational',cause:'timeout',revision:1,candidate:null,context:null,currentRule:null,contentHash:null,evidenceHash:null,findings:[],createdAt:'2026-11-21T12:00:00Z',updatedAt:'2026-11-21T12:00:00Z',dispositionReason:null,citations:[],checks:[],history:[],affectedVersions:0,affectedSteps:0,sourceDiffs:[]};view.queue=[detail];
  const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view,filters:{},detail}));
  expect(elements(html,'form').filter(form=>form.html.includes('name="itemId" value="timed-out"')).map(form=>form.html.includes('value="dismissed"'))).toEqual([true]);
 });
});
