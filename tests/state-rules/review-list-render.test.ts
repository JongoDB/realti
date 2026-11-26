import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RuleReviewPanel } from "../../app/admin/state-rules/review-panel";
import type { RuleReviewItemView, RuleReviewOverview } from "../../lib/state-rules/review-types";
import { ruleSchema } from "../../lib/state-rules/model";
import { rule } from "../fixtures/state-packs/builders";
vi.mock("../../app/admin/state-rules/review-actions", () => ({ ruleReviewAction: vi.fn() }));
const original = ruleSchema.parse(rule("MD.synthetic.review", { kind: "task", label: "Public task", requiredDocumentCode: null }));
const item: RuleReviewItemView = { id: "11111111-1111-4111-8111-111111111111", ruleId: original.ruleId, version: 1, state: "pending", kind: "check", cause: "source_changed", revision: 1,
  candidate: original, currentRule: original, context: null, contentHash: null, evidenceHash: null, findings: [], createdAt: "2026-11-26T12:00:00Z", updatedAt: "2026-11-26T12:00:00Z", dispositionReason: null,
  citations: [], checks: [], history: [], affectedVersions: 1, affectedSteps: 0,
  sourceDiffs: [{ sourceId: "public", oldHash: "a".repeat(64), newHash: "b".repeat(64), oldText: "FULL-OLD-SNAPSHOT-CANARY", newText: "FULL-NEW-SNAPSHOT-CANARY" }],
};
const view: RuleReviewOverview = { rules: [], queue: [item], history: [{ ...item, id: "closed-item", state: "resolved" }], pagination: { page: 1, historyPage: 1, hasMore: true, historyHasMore: true }, corrections: [], sources: [], jobs: [],
  budgets: { initial: { capMicros: 0, usedMicros: 0 }, monthly: { capMicros: 0, usedMicros: 0, period: "2026-11" } }, live: { enabled: false, path: null, disabledReasons: [] } };

describe("docs/specs/state-rules.md — RLT-39 summary and selected owner UI", () => {
  it("renders links and collapsed history instead of eagerly rendering full item evidence or action forms", () => {
    const html = renderToStaticMarkup(createElement(RuleReviewPanel, { view, filters: {} }));
    expect(html).not.toContain("FULL-OLD-SNAPSHOT-CANARY"); expect(html).not.toContain("FULL-NEW-SNAPSHOT-CANARY");
    expect(html).not.toContain(">Save candidate</button>");
    expect(html).toContain(`/admin/state-rules?item=${item.id}`);
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Resolved review items/);
    expect(html).toContain("historyPage=2"); expect(html).toContain("page=2");
  });
  it("renders one selected pending detail and links to its real retarget proposal", () => {
    const proposalItemId = "22222222-2222-4222-8222-222222222222";
    const html = renderToStaticMarkup(createElement(RuleReviewPanel, { view, filters: {}, detail: { ...item, proposalItemId } }));
    expect(html.match(new RegExp(`id="review-${item.id}"`, "g"))).toHaveLength(1);
    expect(html).toContain("FULL-OLD-SNAPSHOT-CANARY"); expect(html).toContain("FULL-NEW-SNAPSHOT-CANARY");
    expect(html).toContain(`/admin/state-rules?item=${proposalItemId}`);
    expect(html).toContain("View proposed rule"); expect(html).not.toContain("No proposed rule on file");
  });
});
