import { describe, expect, it, vi } from "vitest";
import { logEvent } from "../../lib/log";

describe("docs/specs/plan.md — content-free event diagnostics", () => {
  it("logs only opaque Plan identifiers and numeric receipts, ignoring household data", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const id = crypto.randomUUID();
    try {
      const event = { msg: "plan command failed", event: "plan.failed" as const, planId: id, stepId: id, dealId: id, mutationId: id, revision: 2, count: 3, version: 1, durationMs: 10, facts: { private: "answer" }, recorder: "person@example.com", targetMoveOn: "2027-01-01" };
      logEvent(event);
      const receipt = JSON.parse(output.mock.calls[0][0]);
      expect(receipt).toEqual({ level: "info", msg: "plan command failed", event: "plan.failed", planId: id, stepId: id, dealId: id, mutationId: id, revision: 2, count: 3, version: 1, durationMs: 10 });
      logEvent({ msg: "plan command failed", event: "plan.failed", revision: NaN, count: -1, version: 1.5, planId: "private content" });
      expect(JSON.parse(output.mock.calls[1][0])).toEqual({ level: "info", msg: "plan command failed", event: "plan.failed" });
    } finally { output.mockRestore(); }
  });
});
