import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it,vi } from "vitest";
import {buttonNames,elements,textContent} from "../helpers/html";
const state=vi.hoisted(()=>({result:null as null|{ok:false;code:string;field?:string}|{ok:true;operation:"export";download:{filename:string;json:string}},pending:false}));
vi.mock("react",async original=>({...await original<typeof import("react")>(),useActionState:()=>[state.result,()=>{},state.pending]}));
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
import {ReviewActionForm} from "../../app/admin/state-rules/review-forms";
describe("docs/specs/state-rules.md · RLT-38 review form feedback",()=>{
 it("announces stale feedback, offers reload and preserves candidate content",()=>{
  state.result={ok:false,code:"stale_item"};state.pending=false;
  const html=renderToStaticMarkup(createElement(ReviewActionForm,{operation:"edit",target:{itemId:"item",expectedRevision:2},label:"Save candidate",fields:[{name:"candidate",label:"Candidate JSON",type:"textarea",value:'{"statement":"Retained public wording"}'}]}));
  expect(textContent(html)).toContain("This rule changed. Reload to review it.");expect(textContent(html)).toContain("Retained public wording");expect(elements(html,"a")[0].attrs.href).toBe("/admin/state-rules");expect(elements(html,"div").some(element=>element.attrs.role==="status")).toBe(true);
 });
 it("keeps a request UUID stable and marks submission unavailable while keeping focus during pending",()=>{
  state.result=null;state.pending=true;const requestId=crypto.randomUUID();
  const html=renderToStaticMarkup(createElement(ReviewActionForm,{operation:"check",target:{itemId:"item",expectedRevision:2},label:"Run independent check",requestId,ai:true}));
  expect(html).toContain(`name="requestId" value="${requestId}"`);expect(elements(html,"button")[0].attrs["aria-disabled"]).toBe("true");expect(elements(html,"button")[0].attrs).not.toHaveProperty("disabled");expect(elements(html,"form")[0].attrs["aria-busy"]).toBe("true");
 });
 it("offers a deliberate separate retry after refusal and a download only after export",()=>{
  state.result={ok:false,code:"provider_denied"};state.pending=false;
  let html=renderToStaticMarkup(createElement(ReviewActionForm,{operation:"check",target:{itemId:"item",expectedRevision:2},label:"Run independent check",requestId:crypto.randomUUID(),ai:true}));
  expect(buttonNames(html)).toContain("Retry with a new request");expect(elements(html,"a")).toEqual([]);
  state.result={ok:true,operation:"export",download:{filename:"PA-2-review.json",json:'{"pack":{},"summary":{}}'}};
  html=renderToStaticMarkup(createElement(ReviewActionForm,{operation:"export",target:{itemId:"item",expectedRevision:2},label:"Export for pack review"}));
  const link=elements(html,"a")[0];expect(link.attrs.download).toBe("PA-2-review.json");expect(JSON.parse(decodeURIComponent(link.attrs.href.split(",")[1]))).toEqual({pack:{},summary:{}});
 });
});
