import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StepDetail, type StepDetailProps, type StepDateView } from "@/components/realti/plan/step-detail";
import type { CompletionView } from "@/lib/plans/completion";
import type { RuleSourceView } from "@/components/realti/rule-source";

// Keep the real completion controls/history; only the server action boundary is
// unavailable to this static renderer. Rendering never invokes a command.
vi.mock("@/lib/plans/completion-actions", () => ({ transitionStepAction: vi.fn() }));
const source: RuleSourceView = { kind: "manual", pin: null, originalStatus: null, status: null, checkStatus: null, effectiveOn: null, verifiedAt: null,
  inputAsOf: "2026-11-12", inputAsOfZone: "UTC", available: true, url: "https://example.com/public", quote: "Public guidance", locator: null, warnings: [], askRole: "agent" };
const date: StepDateView = { kind: "confirmed", on: "2026-11-07", zone: "America/New_York", cutoff: null, computedUtc: null,
  attribution: { actor: "Household member", at: "2026-11-12T17:00:00Z" }, missing: [], derivation: [{ label: "Anchor", value: "November 2, 2026" }, { label: "Counting", value: "5 calendar days, excluding the anchor" }] };
const completion: CompletionView = { stepId: "PRIVATE-STEP-ID", title: "Review the planning period", status: "todo", version: "PRIVATE-VERSION", ownerRole: "lender", ownerLabel: "Lender", requiresNote: true,
  canChange: true, canReset: true, completed: null, history: [{ event: "step.date_confirmed", at: "2026-11-12T17:00:00Z", actor: "Household member", actorRole: "buyer", ownerRole: null, note: "Our saved follow-up", status: null, fields: ["dueOn"] }] };
const common = { title: "Review the planning period", reason: "Confirm the planning facts with your professional.", ownerLabel: "Lender", backHref: "/s/search/plan?homeId=home", source, date };
const render = (props: StepDetailProps) => renderToStaticMarkup(createElement(StepDetail, props));

describe("docs/specs/plan.md — Step detail composes existing controls", () => {
  it("shows stored date evidence and exactly one existing completion history with context-preserving back navigation", () => {
    const html = render({ ...common, mode: "stored", searchId: "search", completion });
    expect(html).toContain("Review the planning period"); expect(html).toContain("November 7, 2026");
    expect(html).toContain("November 2, 2026"); expect(html).toContain("5 calendar days, excluding the anchor");
    expect(html).toContain("Household member"); expect(html).toContain("America/New_York");
    expect(html).toContain("Time of day: Not on file"); expect(html).toContain("Mark done");
    expect(html).toContain("Ask your agent");
    expect(html).toContain("Our saved follow-up"); expect(html.match(/>History</g)).toHaveLength(1);
    expect(html).toContain('href="/s/search/plan?homeId=home"');
  });
  it("renders preview facts without accepting Step identities, actions, completion or history", () => {
    // @ts-expect-error Preview props cannot carry stored mutation/history data.
    const forbidden: StepDetailProps = { ...common, mode: "preview", searchId: "PRIVATE-SEARCH-ID", completion, actions: createElement("button", null, "Forbidden mutation") };
    const html = render(forbidden);
    expect(html).toContain("Review the planning period"); expect(html).toContain("Public guidance");
    expect(html).not.toContain("PRIVATE-"); expect(html).not.toContain("Forbidden mutation"); expect(html).not.toContain("Mark done");
    expect(html).not.toContain("Our saved follow-up"); expect(html).not.toContain(">History<");
  });
  it("keeps a truncated generated statement readable in full without repeating identical text", () => {
    const fullText = `${"A detailed public planning statement. ".repeat(8)}This is the final requirement beyond the shortened title.`;
    const title = `${fullText.slice(0, 199)}…`;
    const html = render({ ...common, title, fullText, mode: "stored", searchId: "search", completion });
    expect(html).toContain(fullText);
    for (const identical of [common.title, common.reason]) {
      const normal = render({ ...common, mode: "preview" });
      const withText = render({ ...common, fullText: identical, mode: "preview" });
      expect(withText).toBe(normal);
    }
  });
  it("uses the page heading for stored detail and a subordinate heading for embedded previews", () => {
    const stored = render({ ...common, mode: "stored", searchId: "search", completion });
    const preview = render({ ...common, mode: "preview" });
    expect(stored).toMatch(/<h1[^>]*>Review the planning period<\/h1>/);
    expect(stored).toMatch(/<h1[^>]*id="plan-step-heading"[^>]*tabindex="-1"[^>]*>/);
    expect(preview).toMatch(/<h3[^>]*>Review the planning period<\/h3>/);
    expect(preview).not.toContain("<h1");
    expect(preview).not.toContain('id="plan-step-heading"');
    expect(preview).not.toContain('<section aria-label="Date"');
  });
  it("distinguishes a proposal from confirmation and keeps unresolved inputs explicit", () => {
    const proposed = render({ ...common, mode: "preview", date: { ...date, kind: "proposed", attribution: null } });
    expect(proposed).toContain("Proposed"); expect(proposed).not.toContain("Confirmed by"); expect(proposed).not.toContain("Past due");
    const unresolved = render({ ...common, mode: "preview", date: { ...date, kind: "unresolved", on: null, attribution: null, missing: ["Confirm the planning anchor with your agent."] } });
    expect(unresolved).toContain("Confirm the planning anchor with your agent."); expect(unresolved).toContain("Not on file");
    expect(unresolved).not.toContain("November 7, 2026"); expect(unresolved).not.toContain("Confirmed by");
    const unknownZone = render({ ...common, mode: "preview", date: { ...date, kind: "proposed", attribution: null, zone: null, cutoff: "17:00:00" } });
    expect(unknownZone).not.toContain("17:00:00 · UTC");
    expect(unknownZone).toContain("17:00:00 · Not on file");
  });
  it("labels legacy dates without fabricating attribution and hides unavailable document titles", () => {
    const html = render({ ...common, mode: "stored", searchId: "search", completion: { ...completion, canChange: false, canReset: false },
      date: { ...date, kind: "legacy", attribution: null }, documents: [{ available: false, title: "PRIVATE DOCUMENT TITLE" }],
    });
    expect(html).toContain("Date confirmation: Not on file"); expect(html).not.toContain("Confirmed by");
    expect(html).not.toContain("PRIVATE DOCUMENT TITLE"); expect(html).not.toContain("Mark done"); expect(html).toContain("This step is read-only.");
  });
  it("names the lender beside a legacy confirmation gap", () => {
    const html = render({ ...common, source: { ...source, askRole: "lender" }, mode: "stored", searchId: "search", completion,
      date: { ...date, kind: "legacy", attribution: null, cutoff: "17:00:00" },
    });
    expect(html).toContain("Date confirmation: Not on file · Ask your lender");
    expect(html).not.toContain("Confirmed by");
  });
  it("names the lender beside an unknown cutoff without adding confirmed urgency to a proposal", () => {
    const html = render({ ...common, source: { ...source, askRole: "lender" }, mode: "preview", date: { ...date, kind: "proposed", attribution: null } });
    expect(html).toContain("Time of day: Not on file · Ask your lender");
    expect(html).not.toContain("Past due"); expect(html).not.toContain("Confirmed by");
  });
  for (const kind of ["proposed", "unresolved"] as const) {
    it(`names who can confirm the ${kind} date and its inputs inside the Date details`, () => {
      const html = render({ ...common, mode: "preview", source: { ...source, askRole: kind === "proposed" ? "lender" : null },
        date: { ...date, kind, on: kind === "unresolved" ? null : date.on, attribution: null },
      });
      const details = html.match(/<section[^>]*><h2[^>]*>Date<\/h2>[\s\S]*?<\/section>/)?.[0];
      expect(details).toContain(`Confirm the date and its inputs with your ${kind === "proposed" ? "lender" : "agent or attorney"}`);
      expect(details).not.toContain("Confirmed by");
    });
  }
  it("labels metadata-only files and missing required documents without exposing guarded titles", () => {
    const html = render({ ...common, mode: "stored", searchId: "search", completion, requiredDocumentRole: "lender",
      documents: [{ title: "Mortgage planning checklist", available: true, metadataOnly: true }, { title: "PRIVATE DOCUMENT TITLE", available: false, metadataOnly: true }],
    });
    expect(html).toContain("Mortgage planning checklist");
    expect(html.match(/File: Not on file/g) ?? []).toHaveLength(1);
    expect(html).toContain("Document: Not on file · Ask your lender for the signed copy");
    expect(html).not.toContain("PRIVATE DOCUMENT TITLE");
    const missing = render({ ...common, mode: "preview", requiredDocumentRole: "lender" });
    expect(missing).toContain("Document: Not on file · Ask your lender for the signed copy");
    const storedFile = render({ ...common, mode: "preview", documents: [{ title: "Shared checklist", available: true, metadataOnly: false }] });
    expect(storedFile).not.toContain("File: Not on file");
  });
  it("keeps required signed-copy guidance when a visible document has a stored file", () => {
    // The safe boolean represents file presence, not verification or signedness.
    const html = render({ ...common, mode: "stored", searchId: "search", completion, requiredDocumentRole: "lender",
      documents: [{ title: "Shared lender checklist", available: true, metadataOnly: false }],
    });
    expect(html).toContain("Shared lender checklist");
    expect(html).toContain("Document: Not on file · Ask your lender for the signed copy");
    expect(html).not.toContain("File: Not on file");
    expect(html).not.toMatch(/signed (?:copy|document) (?:on file|available|verified)/i);
  });
  it("keeps document headings without duplicate named regions across preview details", () => {
    const html = renderToStaticMarkup(createElement("div", null,
      createElement(StepDetail, { ...common, mode: "preview", requiredDocumentRole: "lender" }),
      createElement(StepDetail, { ...common, title: "Confirm the title checklist", mode: "preview", requiredDocumentRole: "title company" }),
    ));
    expect(html.match(/<h2[^>]*>Documents<\/h2>/g)).toHaveLength(2);
    expect(html).not.toMatch(/<section[^>]*aria-label=/);
    expect(html).toContain("Ask your lender for the signed copy");
    expect(html).toContain("Ask your title company for the signed copy");
    expect(html).not.toContain("PRIVATE-STEP-ID"); expect(html).not.toContain("Mark done");
  });
});
