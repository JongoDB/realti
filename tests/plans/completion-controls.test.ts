import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StepCompletion } from "../../components/realti/plan/step-completion";
import type { CompletionView } from "../../lib/plans/completion";
vi.mock("react", async original => ({ ...await original<typeof React>() }));
vi.mock("../../lib/plans/completion-actions", () => ({ transitionStepAction: vi.fn() }));
const view: CompletionView = { stepId: "step", title: "Work", status: "todo", version: "same-step", ownerRole: "lender", ownerLabel: "Lender", requiresNote: true, canChange: true, canReset: true, completed: null, history: [] };
describe("docs/specs/plan.md — completion control permission refresh", () => {
  it("accepts refreshed permissions even when Step content is unchanged", () => {
    // Simulate a mounted control retaining an earlier successful action response.
    const previous = { ...view };
    const spy = vi.spyOn(React, "useState").mockImplementationOnce((() => [{ base: previous, baseVersion: previous.version, view: previous }, vi.fn()]) as typeof React.useState);
    try {
      const html = renderToStaticMarkup(createElement(StepCompletion, { searchId: "search", view: { ...view, canChange: false } }));
      expect(html).toContain("This step is read-only.");
      expect(html).not.toContain(">Mark done<");
    } finally { spy.mockRestore(); }
  });
});

describe("docs/specs/plan.md — permission changes during a save", () => {
  it("shows the failure outside a dialog hidden by revocation", () => {
    let slot = 0;
    const original = React.useState;
    const spy = vi.spyOn(React, "useState").mockImplementation(((initial: unknown) => {
      const index = slot++;
      if (index === 0) return [null, vi.fn()];
      if (index === 1) return [true, vi.fn()]; // open before permissions refreshed
      if (index === 3) return ["This step changed. Reload before saving", vi.fn()];
      return original(initial);
    }) as typeof React.useState);
    try {
      const html = renderToStaticMarkup(createElement(StepCompletion, { searchId: "search", view: { ...view, canChange: false } }));
      expect(html).toContain('role="alert"');
      expect(html).toContain("This step changed. Reload before saving");
    } finally { spy.mockRestore(); }
  });
});
