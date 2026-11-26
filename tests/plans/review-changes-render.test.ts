import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReviewChanges } from "@/app/s/[searchId]/plan/review-changes";
import type { PlanChange, PlanChangesView, PlanProposal } from "@/lib/plans/review";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/s/[searchId]/plan/review-actions", () => ({ reviewPlanChangeAction: vi.fn(), adoptPlanProposalAction: vi.fn(), keepPlanProposalAction: vi.fn() }));
// Date confirmation owns its own calculation, confirmation dialog and command.
vi.mock("@/app/s/[searchId]/plan/step-actions", () => ({ DateConfirmation: ({ label }: { label?: string }) => createElement("button", null, label ?? "Confirm date") }));

const change: PlanChange = {
  stepId: "PRIVATE-STEP-ID", expectedReviewHash: "a".repeat(64), causes: ["evidence_changed"], choices: ["keep", "replace"],
  old: { title: "Our edited title", reason: "Our edited reason", domain: "financing", ownerRole: "lender", assignedUserId: "PRIVATE-ACCOUNT-ID",
    source: { kind: "state_rule", ruleId: "planning-period", ruleVersion: "1", url: "https://example.com/old", quote: "Original public quote", locator: "Section 1", available: true, notice: null },
    date: { kind: "manual", on: "2026-12-01", by: "Household member", at: "2026-11-25T17:00:00Z" } },
  proposed: { title: "Proposed title", reason: "Proposed reason", domain: "general", ownerRole: "buyer", assignedUserId: null,
    source: { kind: "state_rule", ruleId: "planning-period", ruleVersion: "2", url: "https://example.com/new", quote: "Proposed public quote", locator: "Section 2", available: true, notice: null },
    date: { kind: "proposed", on: "2026-12-03", zone: "America/New_York", cutoff: null } },
  preservedFields: ["title", "reason", "domain", "ownerRole", "assignedUserId"], notices: ["Not carried over", "This assignment is no longer valid for the proposed step."],
};
const view = (changes: PlanChange[] = [change], proposals: PlanProposal[] = []): PlanChangesView => ({ ok: true, changes, proposals, gaps: [], warnings: [] });
const render = (value: PlanChangesView) => renderToStaticMarkup(createElement(ReviewChanges, { searchId: "PRIVATE-SEARCH-ID", view: value }));

describe("docs/specs/plan.md — explicit Plan change review", () => {
  it("compares all old and proposed fields and offers explicit, unchecked per-field adoption", () => {
    const html = render(view());
    for (const text of ["Existing step", "Proposed step", "Our edited title", "Proposed title", "Our edited reason", "Proposed reason", "Financing", "General", "Lender", "Buyer", "Assigned", "Unassigned"]) expect(html).toContain(text);
    for (const field of ["title", "reason", "area", "owner", "assignment"]) expect(html).toContain(`Use proposed ${field}`);
    expect(html.match(/type="checkbox"/g)).toHaveLength(6);
    expect(html).not.toContain("checked=");
    expect(html).toContain("Household edits carry over unless you choose a proposed field.");
    expect(html).toContain("Drop the household-set date and use the proposal");
    expect(html).toContain("Keep existing step"); expect(html).toContain("Replace with proposed step");
    expect(html).toContain("Not carried over"); expect(html).toContain("This assignment is no longer valid");
    expect(html).not.toContain("PRIVATE-");
  });
  it("compares actual dates and guarded source bundles without fabricating confirmation", () => {
    const html = render(view());
    expect(html).toContain("December 1, 2026"); expect(html).toContain("December 3, 2026");
    expect(html).toContain("Household-set date"); expect(html).toContain("Set by"); expect(html).toContain("Household member");
    expect(html).toContain("Proposed date"); expect(html).not.toContain("Confirmed by");
    expect(html).toContain("planning-period · 1"); expect(html).toContain("planning-period · 2");
    expect(html).toContain("Original public quote"); expect(html).toContain("Proposed public quote");
    expect(html).toContain("Section 1"); expect(html).toContain("Section 2");
    expect(html).toContain('href="https://example.com/old"'); expect(html).toContain('href="https://example.com/new"');
  });
  it("offers only real date choices through the existing confirmation control", () => {
    const html = render(view([{ ...change, choices: ["confirm_date", "keep_date"], causes: ["date_changed"], preservedFields: [], old: { ...change.old, date: { kind: "confirmed", on: "2026-12-01" } } }]));
    expect(html).toContain("Confirm new date"); expect(html).toContain("Keep existing date");
    expect(html).not.toContain("Replace with proposed step"); expect(html).not.toContain("Keep existing step");
    expect(html).not.toContain('type="checkbox"');
  });
  it("shows both typed counting conventions without dumping unrelated fact values", () => {
    const convention: NonNullable<PlanChange["old"]["date"]["derivation"]> = {
      schemaVersion: 1, propertyZone: "America/New_York", computedUtc: null, absoluteDate: null,
      period: { kind: "period", anchor: "events.confirmed", anchorChoice: null, offset: { days: 5, direction: "after" }, count: "calendar", includeAnchor: false,
        calendarId: null, calendarVersion: null, roll: "none", cutoff: null, zone: "property" },
      inputs: { "events.confirmed": { value: { on: "2026-11-26", at: null, zone: null }, provenance: "household_confirmed", asOf: "2026-11-25T17:00:00Z" },
        "unrelated.secret": { value: "PRIVATE-UNRELATED-FACT", provenance: "household_confirmed", asOf: "2026-11-25T17:00:00Z" } },
    };
    const html = render(view([{ ...change, old: { ...change.old, date: { kind: "confirmed", on: "2026-12-01", derivation: convention } },
      proposed: { ...change.proposed!, date: { ...change.proposed!.date, derivation: { ...convention, period: { ...convention.period, offset: { days: 7, direction: "before" }, includeAnchor: true } } } } }]));
    expect(html).toContain("November 26, 2026"); expect(html).toContain("Calendar days");
    expect(html).toContain("After anchor"); expect(html).toContain("Before anchor");
    expect(html).toContain("Include anchor"); expect(html).toContain("Inputs as of");
    expect(html).not.toContain("PRIVATE-"); expect(html).not.toContain("schemaVersion");
  });
  it("keeps adoption of Earlier work separate from archived-step mutation", () => {
    const proposal: PlanProposal = { ...change, choices: ["adopt", "keep_earlier"], contextKey: "PRIVATE-CONTEXT", semanticKey: "PRIVATE-SEMANTIC", comparisonOnly: true };
    const html = render(view([], [proposal]));
    expect(html).toContain("Add as new step"); expect(html).toContain("Keep in Earlier work");
    expect(html).not.toContain("Replace with proposed step"); expect(html).not.toContain("PRIVATE-");
  });
  it("leaves unresolved and ambiguous work explicit without inventing a replacement", () => {
    const value = view([{ ...change, proposed: null, choices: ["keep"], preservedFields: [], notices: ["Replacement not on file · Ask your agent or attorney to review these changes."] }]);
    value.gaps = [{ code: "guidance", text: "Local rule not on file: ask your title company" }];
    value.warnings = ["State guide not ready · Some steps are not on file"];
    const html = render(value);
    expect(html).toContain("Keep existing step"); expect(html).not.toContain("Replace with proposed step");
    expect(html).toContain("Replacement not on file"); expect(html).toContain("Local rule not on file"); expect(html).toContain("State guide not ready");
  });
  it("strips unavailable document quotes, locators and unsafe links defensively", () => {
    const html = render(view([{ ...change, old: { ...change.old, source: { ...change.old.source, kind: "document", available: false, quote: "PRIVATE-QUOTE", locator: "PRIVATE-LOCATOR", url: "https://example.com/PRIVATE-URL" } },
      proposed: { ...change.proposed!, source: { ...change.proposed!.source, url: "javascript:PRIVATE-SCRIPT" } } }]));
    expect(html).toContain("Source document unavailable · Ask the household to share it");
    expect(html).not.toContain("PRIVATE-"); expect(html).not.toContain("javascript:");
  });
  it("shows the empty state without offering mutations", () => {
    const html = render(view([]));
    expect(html).toContain("No Plan changes to review"); expect(html).not.toContain("<button");
  });
  it("retains the review focus target and live status region when all reviewed rows disappear", () => {
    for (const value of [view(), view([])]) {
      const html = render(value);
      expect(html).toMatch(/<h2[^>]*id="plan-change-review"[^>]*tabindex="-1"[^>]*>Review Plan changes<\/h2>/);
      expect(html).toMatch(/<p[^>]*role="status"[^>]*aria-live="polite"[^>]*><\/p>/);
      expect(html.indexOf('role="status"')).toBeLessThan(html.indexOf("<article") === -1 ? html.length : html.indexOf("<article"));
    }
  });
  it("keeps one review landmark when several comparisons repeat source and date headings", () => {
    const html = render(view([change, { ...change, stepId: "ANOTHER-PRIVATE-STEP", expectedReviewHash: "b".repeat(64) }]));
    expect(html.match(/<section[^>]*aria-label=/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Review Plan changes"');
    expect(html.match(/<h4[^>]*>Date<\/h4>/g)).toHaveLength(4);
    expect(html.match(/<h2[^>]*>Source<\/h2>/g)).toHaveLength(4);
  });
});
