import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RuleSource, type RuleSourceView, type ReferenceSourceView } from "@/components/realti/rule-source";

const source: RuleSourceView = {
  kind: "state_rule", pin: { ruleId: "PA.planning", ruleVersion: "1" }, originalStatus: "AI-drafted", status: "needs-re-check", checkStatus: null,
  effectiveOn: "2026-01-01", verifiedAt: null, inputAsOf: "2026-11-12", inputAsOfZone: "America/New_York",
  available: true, url: "https://example.com/public-rule", quote: "Ask your professional to confirm this period.", locator: "Section 4",
  warnings: ["Rule updated · Ask your agent to review"], askRole: "agent",
};
const render = (value: RuleSourceView) => renderToStaticMarkup(createElement(RuleSource, { value }));

describe("docs/specs/plan.md — shared rule source presentation", () => {
  it("retains the original pinned badge beside live warnings without inventing a passing check", () => {
    const html = render(source);
    expect(html).toContain("PA.planning"); expect(html).toContain("1");
    expect(html).toContain("AI-drafted"); expect(html).toContain("Needs re-check");
    expect(html).toContain("Rule updated · Ask your agent to review");
    expect(html).toContain("Not on file"); expect(html).not.toContain("Passed"); expect(html).not.toContain("Confirmed");
    expect(html).toContain("AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.");
    expect(html).toContain('href="https://example.com/public-rule"');
    expect(html).toContain("Ask your professional to confirm this period."); expect(html).toContain("Section 4");
  });
  it("keeps effective, verified and input dates distinct and never infers the original badge from current status", () => {
    const html = render({ ...source, originalStatus: null, status: "Confirmed", checkStatus: null, verifiedAt: "2026-11-10T17:00:00Z", warnings: [] });
    expect(html).toContain("January 1, 2026"); expect(html).toContain("November 10, 2026"); expect(html).toContain("November 12, 2026");
    expect(html).toContain("Confirmed"); expect(html).not.toContain("Passed");
    expect(html).toMatch(/data-slot="badge"[^>]*>Not on file<\/span>/);
    expect(html).toContain("Not on file"); expect(html).toContain("America/New_York");
  });
  it("does not render an unavailable Document quote, locator or link even if supplied", () => {
    const html = render({ ...source, kind: "document", pin: null, originalStatus: null, status: null, available: false,
      url: "https://example.com/private-document", quote: "PRIVATE DOCUMENT CONTENT", locator: "PRIVATE LOCATOR", warnings: [],
    });
    expect(html).toContain("Source document unavailable · Ask the household to share it");
    expect(html).not.toContain("PRIVATE DOCUMENT CONTENT"); expect(html).not.toContain("PRIVATE LOCATOR"); expect(html).not.toContain("private-document");
  });
  it("handles absent evidence and invalid timestamps without inventing dates or a source URL", () => {
    const html = render({ ...source, kind: "manual", pin: null, originalStatus: null, status: null, available: false,
      url: null, quote: null, locator: null, effectiveOn: null, verifiedAt: null, inputAsOf: "invalid", warnings: [],
    });
    expect(html).toContain("Source: Not on file · Ask your agent or attorney");
    expect(html).not.toContain("Invalid Date"); expect(html).not.toContain("January 1"); expect(html).not.toContain('href=');
  });
  it("names the lender to ask about unknown checks and dates even when the public source URL is available", () => {
    const html = render({ ...source, askRole: "lender", warnings: [], checkStatus: null, effectiveOn: null, verifiedAt: null });
    expect(html).toContain('href="https://example.com/public-rule"');
    expect(html).toContain("Not on file"); expect(html).toContain("Ask your lender");
    expect(html).not.toContain("Passed");
  });
  it("gives a long public URL a shrinkable text child while preserving the complete link", () => {
    const url = "https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/";
    const html = render({ ...source, url });
    expect(html).toContain(`href="${url}"`);
    const link = html.match(/<a[^>]*>[\s\S]*?<\/a>/)?.[0];
    expect(link).toMatch(/<span[^>]*class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\][^"]*"[^>]*>/);
    expect(link).toContain(`>${url}</span>`);
    expect(link).toContain("min-h-11");
  });
  it.each([
    ["law", "Law"], ["regulation", "Regulation"], ["public_form", "Public form"], ["custom", "Custom"], ["explanation", "Explanation"],
  ] as const)("shows the supplied %s authority separately from rule status", (authorityKind, label) => {
    const html = render({ ...source, authorityKind });
    expect(html).toMatch(new RegExp(`<dt[^>]*>Authority</dt><dd[^>]*>${label}</dd>`));
    expect(html).toContain("AI-drafted"); expect(html).toContain("Needs re-check"); expect(html).not.toContain("Passed");
  });
  it("keeps absent authority unknown rather than inferring law from a source URL or status", () => {
    const html = render({ ...source, status: "Confirmed", authorityKind: null });
    expect(html).toMatch(/<dt[^>]*>Authority<\/dt><dd[^>]*>Not on file<\/dd>/);
  });
});

describe("docs/specs/cash-to-close.md — shared public reference evidence", () => {
  const reference: ReferenceSourceView = {kind:"reference",url:"https://www.phfa.org/forms/sellersguide/appendices/a.pdf",publisher:"PHFA",locator:"Appendix A, county row",sourcePeriod:"July 2026",effectiveOn:"2026-07-01",checkedAt:"2026-11-12",warnings:["Automated source checks disabled"],available:true,askRole:"lender"};
  const renderReference=(value:ReferenceSourceView)=>renderToStaticMarkup(createElement(RuleSource,{value}));
  it("lets a composing assistance section own guidance while retaining every source fact and warning",()=>{
    const html=renderToStaticMarkup(createElement(RuleSource,{value:reference,showGuidance:false}));
    expect(html).not.toContain("AI can make mistakes");expect(html).not.toContain("Ask your lender");
    expect(html).toContain("Reference checked");expect(html).toContain("November 12, 2026");
    expect(html).toContain("July 1, 2026");expect(html).toContain("Appendix A, county row");
    expect(html).toContain("Automated source checks disabled");expect(html).toContain(`href="${reference.url}"`);
  });
  it("shows reference checking and effectiveness separately without implying rule confirmation",()=>{
    const html=renderReference(reference);
    expect(html).toContain("Reference checked");expect(html).toContain("November 12, 2026");
    expect(html).toContain("July 1, 2026");expect(html).toContain("July 2026");
    expect(html).toContain("PHFA");expect(html).toContain("Appendix A, county row");
    expect(html).toContain("Automated source checks disabled");
    expect(html).not.toMatch(/Confirmed|Passed|Rule pin|Input as of/);
    expect(html).toContain("AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.");
  });
  it("keeps unknown dates explicit instead of substituting checked time for effectiveness",()=>{
    const html=renderReference({...reference,effectiveOn:null,checkedAt:null,sourcePeriod:null,warnings:[]});
    expect(html).toContain("Reference checked");expect(html).toContain("Source effective date");
    expect(html).toContain("Not on file");expect(html).not.toContain("July");expect(html).not.toContain("November");
    expect(html).toContain("Ask your lender");
  });
  it("suppresses unavailable reference locators and links while retaining honest dates and warnings",()=>{
    const html=renderReference({...reference,available:false,url:"https://example.invalid/unavailable",locator:"UNAVAILABLE LOCATOR",warnings:["Program details need re-check · Confirm current terms with PHFA"]});
    expect(html).not.toContain("UNAVAILABLE LOCATOR");expect(html).not.toContain("example.invalid");
    expect(html).toContain("Program details need re-check");expect(html).toContain("November 12, 2026");
  });
});
