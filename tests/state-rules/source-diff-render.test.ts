import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildSourceDiff, ruleFieldChanges, type SourceDiffInput } from "@/lib/state-rules/source-diff";
import { SourceDiff } from "@/app/admin/state-rules/source-diff";
import { RuleDiff } from "@/app/admin/state-rules/rule-diff";
import { RuleReviewPanel } from "@/app/admin/state-rules/review-panel";
import type { RuleReviewOverview, RuleReviewItemView, RuleReviewView } from "@/lib/state-rules/review-types";
import { ruleSchema } from "@/lib/state-rules/model";
import { rule } from "../fixtures/state-packs/builders";

vi.mock("@/app/admin/state-rules/review-actions", () => ({ ruleReviewAction: vi.fn() }));
const sourceId = "public.synthetic", oldHash = "a".repeat(64), newHash = "b".repeat(64);
const oldText = "Introduction\nQuoted public term.\nUnchanged ending\n";
const quote = "Quoted public term.";
const start = oldText.indexOf(quote);
const input = (newText: string | null): SourceDiffInput => ({ sourceId, oldHash, newHash, oldText, newText,
  quotes: [{ sourceId, snapshotHash: oldHash, quote, start, end: start + quote.length }],
});
const render = (diff: SourceDiffInput) => renderToStaticMarkup(createElement(SourceDiff, { diff }));

describe("docs/specs/state-rules.md — RLT-39 owner source and rule diffs", () => {
  it("highlights only exact citation ranges bound to their own permitted snapshot", () => {
    const diff = input("Changed introduction\nQuoted public term.\nUnchanged ending\n");
    diff.quotes!.push(
      { sourceId: "other-source", snapshotHash: oldHash, quote, start: 0, end: quote.length },
      { sourceId, snapshotHash: "c".repeat(64), quote, start, end: start + quote.length },
      { sourceId, snapshotHash: oldHash, quote: "PRIVATE INVALID QUOTE", start: 0, end: 2 },
    );
    const result = buildSourceDiff(diff);
    expect(result.oldRanges).toEqual([{ start, end: start + quote.length }]);
    const html = render(diff);
    expect(html.match(/<mark(?:\s[^>]*)?>Quoted public term\.<\/mark>/g)).toHaveLength(2);
    expect(html).not.toContain("PRIVATE INVALID QUOTE");
    const unavailable = render({ ...diff, newText: null });
    expect(unavailable).toContain("Source comparison is not on file. Review permitted source evidence.");
    expect(unavailable).not.toContain("Removed");
  });
  it("finds the uniquely matching old quote at its new offset and renders a complete escaped line diff", () => {
    const newText = "<script>untrusted source text</script>\nMoved introduction\nQuoted public term.\nUnchanged ending\n";
    const diff = input(newText), result = buildSourceDiff(diff);
    const newStart = newText.indexOf(quote);
    expect(result.newRanges).toEqual([{ start: newStart, end: newStart + quote.length }]);
    expect(result.quoteNeedsReview).toBe(false);
    expect(result.blocks.filter(block => block.kind !== "added").map(block => block.text).join("")).toBe(oldText);
    expect(result.blocks.filter(block => block.kind !== "removed").map(block => block.text).join("")).toBe(newText);
    const html = render(diff);
    expect(html).toContain("Added"); expect(html).toContain("Removed");
    expect(html).toContain("&lt;script&gt;untrusted source text&lt;/script&gt;"); expect(html).not.toContain("<script>");
    const large = buildSourceDiff({ ...diff, oldText: "Old line\n".repeat(600), newText: "New line\n".repeat(600), quotes: [] });
    expect(large.simplified).toBe(true);
    expect(large.blocks.filter(block => block.kind !== "added").map(block => block.text).join("")).toBe("Old line\n".repeat(600));
    expect(large.blocks.filter(block => block.kind !== "removed").map(block => block.text).join("")).toBe("New line\n".repeat(600));
  });
  it("leaves absent or ambiguous changed-side quotes unhighlighted with fixed review guidance", () => {
    for (const newText of ["The cited term was removed.\n", `${quote}\n${quote}\n`]) {
      const diff = input(newText), result = buildSourceDiff(diff);
      expect(result.oldRanges).toEqual([{ start, end: start + quote.length }]);
      expect(result.newRanges).toEqual([]); expect(result.quoteNeedsReview).toBe(true);
      const html = render(diff);
      expect(html).toContain("This quote no longer appears exactly once in the changed source. Review the full diff.");
      expect(html.match(/<mark(?:\s[^>]*)?>Quoted public term\.<\/mark>/g)).toHaveLength(1);
    }
  });
  it("preserves leading source newlines across HTML parsing without pre hydration drift", () => {
    for (const diff of [
      { ...input("New introduction\n\nTail"), oldText: "Old introduction\n\nTail", quotes: [] },
      { ...input(null), oldText: "\n\nQuoted public term.", quotes: [] },
    ]) {
      const html = render(diff);
      const preContents = [...html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g)].map(match => match[1]);
      expect(preContents.length).toBeGreaterThan(0);
      // HTML strips a newline directly following <pre>. An inner element
      // preserves that exact newline instead of changing the source text.
      expect(preContents.some(content => content.startsWith("\n"))).toBe(false);
      expect(html).toContain(diff.newText === null ? "\n\nQuoted public term." : "\nTail");
    }
  });
  it("keeps repeated review cards out of duplicate named landmarks while retaining labelled actions", () => {
    const currentRule = ruleSchema.parse(rule("MD.synthetic.review", { kind: "task", label: "Public task", requiredDocumentCode: null }));
    const queue = ["first", "second"].map(id => ({ id, ruleId: currentRule.ruleId, version: 1, state: "pending" as const, kind: "check", cause: "source_changed", revision: 1,
      currentRule, candidate: currentRule, context: null, contentHash: null, evidenceHash: null, findings: [], createdAt: "2026-11-26T12:00:00Z", updatedAt: "2026-11-26T12:00:00Z", dispositionReason: null,
      citations: [], checks: [], history: [], affectedVersions: 1, affectedSteps: 0, sourceDiffs: [],
    }));
    const view: RuleReviewOverview = { rules: [], queue, corrections: [], budgets: { initial: { capMicros: 0, usedMicros: 0 }, monthly: { capMicros: 0, usedMicros: 0, period: "2026-11" } },
      live: { enabled: false, path: null, disabledReasons: [] }, sources: [], jobs: [] };
    const selectedRule:RuleReviewView={ruleId:currentRule.ruleId,version:1,contentHash:"synthetic",rule:currentRule,status:"AI-drafted",verificationBadge:"AI-drafted",revision:1,lastVerifiedAt:null,confirmedAt:null,reviewer:null,basis:null,eligibleToConfirm:false,blockedReasons:[],currentEvidenceHash:null,citations:[],checks:[],history:[],affectedVersions:1,affectedSteps:0};
    const html = renderToStaticMarkup(createElement(RuleReviewPanel, { view, filters: {}, detail:queue[0], selectedRule }));
    const names = [...html.matchAll(/<(?:form|section)\b[^>]*\baria-label="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(names).size).toBe(names.length);
    for (const heading of ["Current rule", "Proposed rule", "Quoted public evidence", "Independent check findings"]) expect(html).toContain(`<h4 class="font-semibold">${heading}</h4>`);
    expect(html.match(/>Save candidate<\/button>/g)).toHaveLength(1);
    expect(html.match(/>Dismiss item<\/button>/g)).toHaveLength(1);
    expect(html.match(/<label[^>]*>Disposition reason<\/label>/g)).toHaveLength(2);
    expect(html.match(/<form\b/g)!.length).toBeGreaterThan(10);
  });
  it("shows changed material fields and retains the current rule when no proposed rule exists", () => {
    const currentRule = ruleSchema.parse(rule("MD.synthetic.review", { kind: "task", label: "Original public task", requiredDocumentCode: null }));
    const candidate = { ...currentRule, version: 2, statement: "Proposed public statement", effect: { ...currentRule.effect, kind: "task" as const, label: "Proposed public task", requiredDocumentCode: null } };
    expect(ruleFieldChanges(currentRule, candidate).map(change => change.field)).toEqual(expect.arrayContaining(["version", "statement", "effect"]));
    expect(ruleFieldChanges(currentRule, { ...currentRule, lastVerifiedAt: "2026-11-26T12:00:00Z" })).toEqual([]);
    const changed = renderToStaticMarkup(createElement(RuleDiff, { currentRule, candidate }));
    expect(changed).toContain("Proposed public statement"); expect(changed).toContain("Original public task"); expect(changed).toContain("Proposed public task");
    const root:RuleReviewItemView={ id: "review-synthetic", ruleId: currentRule.ruleId, version: 1, state: "pending", kind: "check", cause: "source_changed", revision: 1,
      currentRule, candidate: null, context: null, redraftRequired: true, contentHash: null, evidenceHash: null, findings: [], createdAt: "2026-11-26T12:00:00Z", updatedAt: "2026-11-26T12:00:00Z", dispositionReason: null,
      citations: [], checks: [], history: [], affectedVersions: 1, affectedSteps: 0, sourceDiffs: [],
    };
    const view: RuleReviewOverview = { rules: [], queue: [root], corrections: [], budgets: { initial: { capMicros: 0, usedMicros: 0 }, monthly: { capMicros: 0, usedMicros: 0, period: "2026-11" } },
      live: { enabled: false, path: null, disabledReasons: [] }, sources: [], jobs: [] };
    const html = renderToStaticMarkup(createElement(RuleReviewPanel, { view, filters: {}, detail:root }));
    expect(html).toContain(currentRule.statement); expect(html).toContain(currentRule.reason);
    expect(html).toContain("No proposed rule on file");
    expect(html).toContain("New evidence could not safely retarget this rule. Review the source changes and prepare a revised candidate.");
    // Source-change roots retain the old loaded envelope in candidate for edit
    // mechanics. A real retarget proposal is a separate candidate item.
    const retained = renderToStaticMarkup(createElement(RuleReviewPanel, { view, filters: {}, detail:{ ...root, currentRule:null, candidate:currentRule } }));
    expect(retained).toContain("No proposed rule on file");
    expect(retained).not.toContain("No rule content changes on file.");
    expect(retained).toContain(currentRule.statement);
  });
});
