import { describe, expect, it } from "vitest";
import { planActionError } from "../../app/s/[searchId]/plan/action-error";
import { planCopy } from "../../lib/copy/plan";
describe("docs/specs/plan.md · failed Plan actions", () => {
  it("tells the household to reload after the domain's stale_revision response", () => {
    expect(planActionError("stale_revision")).toBe(planCopy.stale);
  });
  it("never echoes arbitrary server error text into the Plan", () => {
    expect(planActionError("PRIVATE-DATABASE-DETAIL")).toBe(planCopy.actionFailed);
  });
  it("preserves the fixed unreadable-intake failure on mutations", () => {
    expect(planActionError("intake_unreadable")).toBe(planCopy.unreadable);
  });
});
