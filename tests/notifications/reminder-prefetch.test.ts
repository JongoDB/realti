import { beforeEach, describe, expect, it } from "vitest";
import { resetApp } from "../helpers/db";
import { planContext } from "../../lib/deals/context";
import { stepReadOnlyReason } from "../../lib/plans/lifecycle";
import { datedReminderFixture } from "./reminder-fixtures";

describe("docs/specs/notifications.md: authorized lifecycle prefetch", () => {
  beforeEach(resetApp);
  it("rejects prefetched rows for a different Step rather than skipping lifecycle authority", async () => {
    const f = await datedReminderFixture(2);
    await f.db.transaction(async tx => {
      const ctx = await planContext(tx, f.owner.id, f.searchId, null, Object.assign(new Set<string>(), { render: true }));
      if (!ctx.ok) throw new Error("fixture context");
      await expect(stepReadOnlyReason(tx, ctx, f.steps[0], {
        planId: ctx.plan.id, stepId: f.steps[1].id, origin: null, home: null,
      })).rejects.toThrow("lifecycle_prefetch_mismatch");
    });
  });
});
