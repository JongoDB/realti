import { describe, expect, it } from "vitest";
import { preparePlanRequest, type PlanControlsView } from "../../app/s/[searchId]/plan/plan-request";
const view: PlanControlsView = { context: { id: "home-A", addressKey: "address-A" }, revision: 1, canUseHome: true, canBuild: false, canRefresh: false };
describe("docs/specs/plan.md · retry identity", () => {
  it("never replays a possibly committed Use home A as success for home B", () => {
    const a = preparePlanRequest(null, "search", "context", view, () => "request-A");
    const b = preparePlanRequest(a, "search", "context", { ...view, context: { id: "home-B", addressKey: "address-B" } }, () => "request-B");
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
