import { describe, expect, it } from "vitest";
import { preparePlanRequest } from "../../app/s/[searchId]/plan/plan-request";
import type { PlanScreenBase } from "../../lib/plans/screen";
const view: PlanScreenBase = { ok: true, searchName: "Search", context: { id: "home-A", address: "A", addressKey: "address-A" }, activeHome: null, phase: "before_contract", built: false, revision: 1, household: true, canUseHome: true, canBuild: false, canRefresh: false };
describe("docs/specs/plan.md · retry identity", () => {
  it("never replays a possibly committed Use home A as success for home B", () => {
    const a = preparePlanRequest(null, "search", "context", view, () => "request-A");
    const b = preparePlanRequest(a, "search", "context", { ...view, context: { id: "home-B", address: "B", addressKey: "address-B" } }, () => "request-B");
    expect(b.input).toMatchObject({ mutationId: "request-B", homeId: "home-B", addressKey: "address-B" });
  });
  it("retries the exact original payload after an ambiguous response even when revision changes", () => {
    const a = preparePlanRequest(null, "search", "context", view, () => "request-A");
    const retry = preparePlanRequest(a, "search", "context", { ...view, revision: 2 }, () => "unused");
    expect(retry).toEqual(a);
  });
  it("gives changed addresses and other searches their own request identities", () => {
    const a = preparePlanRequest(null, "search", "context", view, () => "request-A");
    expect(preparePlanRequest(a, "search", "context", { ...view, context: { ...view.context!, addressKey: "changed" } }, () => "new-address").input.mutationId).toBe("new-address");
    expect(preparePlanRequest(a, "other-search", "context", view, () => "new-search").input.mutationId).toBe("new-search");
  });
});
