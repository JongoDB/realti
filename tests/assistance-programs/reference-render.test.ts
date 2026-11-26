import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistanceReference } from "@/components/realti/plan/assistance-reference";
import type { AssistanceReferenceView } from "@/lib/assistance-programs/types";
import type { ReferenceSourceView } from "@/components/realti/rule-source";
import { projectAssistanceReference } from "@/lib/assistance-programs/reference";
import { parseAssistanceCatalog } from "@/lib/assistance-programs/catalog";
import { elements, links, textContent } from "../helpers/html";

const source:ReferenceSourceView={kind:"reference",url:"https://www.phfa.org/forms/sellersguide/appendices/a.pdf",publisher:"PHFA",locator:"Appendix A · Philadelphia",sourcePeriod:"July 2026",effectiveOn:"2026-07-01",checkedAt:"2026-11-26",warnings:[],available:true,askRole:"lender"};
const notice="You may qualify — check with PHFA or a participating lender. Realti has not checked eligibility.";
const view:AssistanceReferenceView={state:"PA",noHome:false,eligibilityNotice:notice,automation:"disabled",county:{countyFips:"42101",name:"Philadelphia",limits:{purchasePriceLimitCents:73_060_000,incomeLimitOneTwoCents:14_720_000,incomeLimitThreePlusCents:17_170_000},effectiveFrom:"2026-07-01",checkedAt:"2026-11-26",qualifications:["Published limits apply to one- and two-unit properties.","Targeted-area exceptions appear separately in Appendix A."],sources:[source]},programs:[{id:"khl",name:"Keystone Home Loan",kind:"mortgage",url:"https://www.phfa.org/programs/purchase/khl.aspx",fallbackUrl:null,summary:"A first-mortgage program, not a grant.",publicCriteria:["A minimum credit score of 660 is required for PHIF insured loans."],stale:false,sources:[{...source,url:"https://www.phfa.org/programs/purchase/khl.aspx",locator:null,effectiveOn:null,sourcePeriod:null}]}],notices:[]};
const render=(value:AssistanceReferenceView)=>renderToStaticMarkup(createElement(AssistanceReference,{view:value}));
describe("docs/specs/cash-to-close.md — public assistance reference presentation",()=>{
  const publishedPA=()=>projectAssistanceReference({catalog:parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json","utf8")),state:"PA",countyFips:"42101",hasHome:true,now:new Date("2026-11-26T12:00:00Z"),automationEnabled:false});
  it("shows shared AI and lender guidance once around the real published PA sources",()=>{
    const html=render(publishedPA()),paragraphs=elements(html,"p");
    expect(paragraphs.filter(paragraph=>paragraph.text==="AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.")).toHaveLength(1);
    expect(paragraphs.filter(paragraph=>paragraph.text==="Ask your lender")).toHaveLength(1);
    expect(textContent(html)).toContain("Reference checked");expect(textContent(html)).toContain("Appendix A");
    expect(textContent(html)).toContain("November 26, 2026");expect(links(html).some(link=>link.href===source.url)).toBe(true);
  });
  it("keeps the actual HOMEstead explanation without adding another generic missing-details message",()=>{
    const html=render(publishedPA()),card=elements(html,"article").find(article=>article.text.includes("HOMEstead"));
    expect(card).toBeDefined();expect(card!.text).toContain("HOMEstead details: Not on file · Ask PHFA");
    expect(card!.text).not.toContain("Details: Not on file · Ask PHFA or your lender");
    expect(card!.text).not.toContain("Program details: Not on file · Ask your lender");
    expect(links(card!.html).some(link=>link.href==="https://www.phfa.org/programs/purchase/")).toBe(true);
  });
  it.each(["summary","criteria"])("uses supplied %s details rather than a directory ID or state to avoid duplicate fallback gaps",field=>{
    const html=render({...view,state:"TX",agencyLabel:"Example Agency",county:null,eligibilityNotice:null,programs:[{id:"arbitrary.reference",name:"Public reference",kind:"directory",url:"https://example.gov/details",fallbackUrl:"https://example.gov/",summary:field==="summary"?"Specific agency guidance.":null,publicCriteria:field==="criteria"?["Specific agency guidance."]:[],stale:false,sources:[]}]}),text=textContent(html);
    expect(text).toContain("Specific agency guidance.");
    expect(text).not.toContain("Details: Not on file · Ask Example Agency or your lender");
    expect(text).not.toContain("Program details: Not on file · Ask your lender");
  });
  it("shows the no-catalog gap once without inventing an automation status",()=>{
    const reference=projectAssistanceReference({catalog:null,state:"TX",countyFips:"48453",hasHome:true,now:new Date("2026-11-26T12:00:00Z"),automationEnabled:false});
    const text=textContent(render(reference));
    expect(text.split("Program details: Not on file · Ask your lender")).toHaveLength(2);
    expect(text).not.toMatch(/Automated source checks disabled|Automated source check overdue/);
    expect(reference.automation).toBeNull();
  });
  it("shows both county income bands, the price limit, qualifications and actual source dates without a questionnaire",()=>{
    const html=render(view),text=textContent(html);
    expect(text).toContain("Income limit: 1–2 member households");expect(text).toContain("$147,200");
    expect(text).toContain("Income limit: 3 or more member households");expect(text).toContain("$171,700");
    expect(text).toContain("County purchase-price limit");expect(text).toContain("$730,600");
    expect(text).toContain("Effective for reservations on or after July 1, 2026 · Checked November 26, 2026");
    expect(text).toContain("Confirm with a PHFA participating lender");
    expect(text).toContain("Targeted-area exceptions appear separately in Appendix A.");
    expect(text).toContain(notice);expect(text).toContain("Published criteria, not an eligibility check");
    expect(text).toContain("Automated source checks disabled");expect(text).toContain("Reference checked");
    expect(text).toContain("AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.");
    expect(links(html).some(link=>link.href===source.url)).toBe(true);
    expect(html).not.toMatch(/<(?:form|input|select|button|script)\b/i);
    expect(text).not.toMatch(/Confirmed|You are eligible|matched programs|best program/i);
  });
  it("preserves the numeric reference when automation is overdue and dates come from a different edition",()=>{
    const html=render({...view,automation:"overdue",county:{...view.county!,effectiveFrom:"2027-07-01",checkedAt:"2027-07-02"}}),text=textContent(html);
    expect(text).toContain("Automated source check overdue");expect(text).toContain("$147,200");
    expect(text).toContain("Effective for reservations on or after July 1, 2027 · Checked July 2, 2027");
  });
  it("keeps stale program names, links and source dates while suppressing criteria and county numbers",()=>{
    const html=render({...view,county:{...view.county!,limits:null},programs:view.programs.map(program=>({...program,stale:true}))}),text=textContent(html);
    expect(text).toContain("Keystone Home Loan");expect(text).toContain("Program details need re-check · Confirm current terms with PHFA");
    expect(text).toContain("County limits: Not on file · Confirm with a PHFA participating lender");
    expect(text).not.toContain("$147,200");expect(text).not.toContain("A first-mortgage program, not a grant.");
    expect(text).not.toContain("660");expect(text).toContain("November 26, 2026");
    expect(links(html).some(link=>link.href===view.programs[0].url)).toBe(true);
  });
  it("shows the no-home gap without inventing a program or county URL",()=>{
    const html=render({state:null,noHome:true,eligibilityNotice:null,automation:"disabled",county:null,programs:[],notices:[]});
    expect(textContent(html)).toContain("Choose a saved home to see its costs and programs. Not on file · Ask your lender or title company");
    expect(links(html)).toHaveLength(0);expect(textContent(html)).not.toContain("You may qualify");
  });
  it("retains official table links for an unknown county and the supplied HOMEstead overview without claiming closure",()=>{
    const html=render({...view,county:null,programs:[...view.programs.map(program=>({...program,sources:[source]})),{id:"homestead",name:"HOMEstead",kind:"directory",url:"https://www.phfa.org/programs/purchase/",fallbackUrl:"https://www.phfa.org/programs/purchase/",summary:null,publicCriteria:["HOMEstead details: Not on file · Ask PHFA"],stale:false,sources:[]}]}),text=textContent(html);
    expect(text).toContain("County limits: Not on file · Confirm with a PHFA participating lender");
    expect(text).toContain("HOMEstead details: Not on file · Ask PHFA");
    expect(links(html).some(link=>link.href===source.url)).toBe(true);
    expect(links(html).some(link=>link.href==="https://www.phfa.org/programs/purchase/")).toBe(true);
    expect(text).not.toMatch(/closed|discontinued/i);
  });
  it("uses an arbitrary catalog agency for unknown counties, stale details and published-limit follow-up",()=>{
    const agencyLabel="Texas Housing Agency";
    const texas:AssistanceReferenceView={...view,state:"TX",agencyLabel,eligibilityNotice:"You may qualify — check with Texas Housing Agency or a participating lender. Realti has not checked eligibility.",county:null,programs:[{id:"tx-public-reference",name:"Texas reference program",kind:"assistance",url:"https://example.gov/texas/details",fallbackUrl:"https://example.gov/texas/",summary:null,publicCriteria:[],stale:true,sources:[]}]};
    const text=textContent(render(texas));
    expect(text).toContain("County limits: Not on file · Confirm with a Texas Housing Agency participating lender");
    expect(text).toContain("Program details need re-check · Confirm current terms with Texas Housing Agency");
    expect(text).toContain("Details: Not on file · Ask Texas Housing Agency or your lender");
    expect(text).not.toContain("PHFA");
    const countyText=textContent(render({...texas,county:{...view.county!,name:"Synthetic Texas county",sources:[]}}));
    expect(countyText).toContain("$147,200");
    expect(countyText).toContain("Confirm with a Texas Housing Agency participating lender");
    expect(countyText).not.toContain("PHFA");
  });
  it.each(["MD","NC","ZZ"])("renders %s directory-only data without inventing PHFA eligibility or an absent agency link",state=>{
    const directories=state==="ZZ"?[]:[{id:"agency",name:state==="MD"?"Maryland Mortgage Program":"NCHFA",kind:"directory" as const,url:state==="MD"?"https://mmp.maryland.gov/":"https://www.nchfa.com/home-buyers",fallbackUrl:null,summary:null,publicCriteria:[],stale:false,sources:[]}];
    const html=render({state,noHome:false,eligibilityNotice:null,automation:"disabled",county:null,programs:directories,notices:[]}),text=textContent(html);
    expect(text).toContain("Program details: Not on file · Ask your lender");
    expect(text).not.toMatch(/PHFA|You may qualify/);
    expect(links(html).map(link=>link.href)).toEqual(directories.map(directory=>directory.url));
  });
});
