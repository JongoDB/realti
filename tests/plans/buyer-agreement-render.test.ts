import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BuyerAgreementGuide, type BuyerAgreementView } from "@/components/realti/plan/buyer-agreement-guide";
import type { RuleSourceView } from "@/components/realti/rule-source";
import { buyerAgreementQuestions } from "@/lib/copy/buyer-agreement";

const national = [
  "A buyer agreement describes the agent's services and pay. Services, duration and compensation are negotiable; compensation is not set by law. Pay must be clearly defined: $0, a flat fee, a percentage or an hourly rate, never open-ended or a range.",
  "NAR's requirement for many real estate professionals took effect August 17, 2024. It calls for an agreement before an agent-led in-person or virtual tour, with exceptions for an independent open-house visit or discussing services. State rules can differ.",
  "Your agreement describes your payment responsibility. You can request and negotiate seller or seller-agent payment. Ask how any contribution affects what you owe and when pay is due.",
];
const questions = "What services and homes does this cover? How long does it last? Is it exclusive? What is the pay and when is it due? Who pays if the seller contributes nothing? How can we change or end it?";
const source: RuleSourceView = {
  kind: "state_rule", pin: { ruleId: "SYNTHETIC.buyer-agreement", ruleVersion: "1" }, originalStatus: "Confirmed", status: "Confirmed", checkStatus: null,
  effectiveOn: "2026-01-01", verifiedAt: null, inputAsOf: "2026-11-25", inputAsOfZone: "UTC", available: true,
  url: "https://example.com/synthetic-buyer-rule", quote: "Synthetic public task evidence.", locator: "Synthetic section 1", warnings: [], askRole: "agent",
};
const task = { title: "Synthetic state agreement task", reason: "Discuss this synthetic task with your agent.", fullText: "The complete synthetic task statement.", source };
type Audience = { household: boolean; hasActiveAgent: boolean };
const audiences = [
  { name: "household without an active agent", household: true, hasActiveAgent: false },
  { name: "household with an active agent", household: true, hasActiveAgent: true },
  { name: "agent preview with no active-agent flag", household: false, hasActiveAgent: false },
  { name: "agent preview with an active-agent flag", household: false, hasActiveAgent: true },
];
const render = (view: BuyerAgreementView, currentPin?: RuleSourceView["pin"], audience: Audience = { household: true, hasActiveAgent: false }) => renderToStaticMarkup(createElement(BuyerAgreementGuide, { view, currentPin, ...audience }));
const decoded = (html: string) => html.replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

describe("docs/specs/plan.md — RLT-47 buyer agreement guide", () => {
  it("renders the three approved national paraphrases with one fixed NAR citation and checked date", () => {
    const html = render({ stateRuleOnFile: false, stateTasks: [] });
    for (const paragraph of national) expect(decoded(html)).toContain(paragraph);
    expect(html.match(/href="https:\/\/www.nar.realtor\/the-facts\/consumer-guide-to-written-buyer-agreements"/g)).toHaveLength(1);
    expect(html).toContain('dateTime="2026-11-12"'); expect(html).toContain("November 12, 2026");
    expect(html).not.toContain("Independent check"); expect(html).not.toContain("Passed");
  });
  it("retains missing signed-copy guidance across roles and active-agent states", () => {
    for (const stateRuleOnFile of [false, true]) {
      for (const audience of audiences) {
        const html = render({ stateRuleOnFile, stateTasks: stateRuleOnFile ? [task] : [] }, null, audience);
        expect(html).toContain("Signed copy: Not on file · Ask your agent for a copy");
        expect(html).not.toMatch(/signed copy (?:on file|available|verified)/i);
        expect(html).not.toContain("Mark done"); expect(html).not.toContain("<form"); expect(html).not.toContain("mailto:");
      }
    }
  });
  it.each(audiences)("limits no-agent guidance and the question dialog for $name", audience => {
    const html = render({ stateRuleOnFile: false, stateTasks: [] }, null, audience);
    expect.soft(html.includes("Ask an agent about services and pay; ask an attorney about terms you do not understand.")).toBe(audience.household && !audience.hasActiveAgent);
    expect.soft(html.includes(">Ask your agent</button>")).toBe(audience.household);
    for (const paragraph of national) expect(decoded(html)).toContain(paragraph);
    expect(html).toContain("Signed copy: Not on file · Ask your agent for a copy");
    expect(html).toContain("State buyer-agreement rule: Not on file · Ask your agent or attorney");
  });
  it("keeps the state gap alongside an eligible custom task instead of hiding the task or inventing state law", () => {
    const html = render({ stateRuleOnFile: false, stateTasks: [{ ...task, source: { ...source, authorityKind: "custom" } }] });
    expect(html).toContain("State buyer-agreement rule: Not on file · Ask your agent or attorney");
    expect(html).toContain(task.title); expect(html).toContain(task.reason); expect(html).toContain(task.fullText);
    expect(html).toContain("Synthetic public task evidence."); expect(html).toContain("Custom");
  });
  it("uses the supplied state coverage flag and exact authority without adding a verification-date gate", () => {
    const html = render({ stateRuleOnFile: true, stateTasks: [{ ...task, source: { ...source, authorityKind: "law" } }] });
    expect(html).not.toContain("State buyer-agreement rule: Not on file");
    expect(html).toContain(task.title); expect(html).toContain("Law"); expect(html).toContain("January 1, 2026");
    expect(html).toContain("Not on file"); expect(html).not.toContain("Passed");
  });
  it("omits only a matching current state source while retaining the task explanation", () => {
    const view = { stateRuleOnFile: true, stateTasks: [task] };
    const html = render(view, source.pin);
    expect(html).toContain(task.title); expect(html).toContain(task.reason); expect(html).toContain(task.fullText);
    expect(html).not.toContain("Synthetic public task evidence.");
    const differentVersion = render(view, { ruleId: source.pin!.ruleId, ruleVersion: "2" });
    expect(differentVersion).toContain("Synthetic public task evidence.");
    expect(render(view, null)).toContain("Synthetic public task evidence.");
  });
  it("reuses the source guard for a related task without exposing unavailable quotes or locators", () => {
    const html = render({ stateRuleOnFile: false, stateTasks: [{ ...task, source: { ...source, available: false, quote: "PRIVATE QUOTE", locator: "PRIVATE LOCATOR", url: "https://example.com/PRIVATE-URL" } }] });
    expect(html).toContain(task.title); expect(html).not.toContain("PRIVATE");
    expect(html).not.toContain("SYNTHETIC-STEP-ID"); expect(html).toContain("Ask your agent");
  });
  it("publishes exactly the six approved questions without a header, numbering or link in the clipboard text", () => {
    expect(buyerAgreementQuestions).toBe(questions);
    expect(buyerAgreementQuestions.match(/\?/g)).toHaveLength(6);
    const html = render({ stateRuleOnFile: false, stateTasks: [] });
    expect(html).toContain(">Ask your agent</button>");
    expect(html).not.toContain("Send questions"); expect(html).not.toContain("<form");
  });
});
