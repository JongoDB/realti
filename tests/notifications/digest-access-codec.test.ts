import { describe, expect, it } from "vitest";

describe("docs/specs/notifications.md: bounded digest access baseline codec", () => {
  const id = () => crypto.randomUUID();
  const at = "2026-11-26T12:00:00.123456Z";
  const baseline = () => ({ version: 1, captureGeneration: 1, observedAt: at, membership: null, participants: [], assignments: [] });
  it("retains SQL timestamp precision and rejects arbitrary keys", async () => {
    const { digestAccessBaselineSchema } = await import("../../lib/notifications/digest-access");
    expect(digestAccessBaselineSchema.parse(baseline()).observedAt).toBe(at);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), privateAddress: "private" }).success).toBe(false);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), observedAt: "not a date" }).success).toBe(false);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), observedAt: "2026-02-30T12:00:00.123456Z" }).success).toBe(false);
  });
  it("limits participants to 500 and assignments to 2000 without truncating", async () => {
    const { digestAccessBaselineSchema } = await import("../../lib/notifications/digest-access");
    const participant = () => ({ participantId: id(), dealId: id(), role: "lender", membershipId: null, inviteEpoch: null, grantedAt: at, continuousFrom: at, basis: "recorded" });
    const assignment = () => ({ stepId: id(), participantId: null, role: "buyer", sourceEventId: null, continuousFrom: at, observedAt: at, basis: "observed" });
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), participants: Array.from({ length: 500 }, participant), assignments: Array.from({ length: 2000 }, assignment) }).success).toBe(true);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), participants: Array.from({ length: 501 }, participant) }).success).toBe(false);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), assignments: Array.from({ length: 2001 }, assignment) }).success).toBe(false);
  });
  it("rejects duplicate identities and invalid roles instead of treating them as grants", async () => {
    const { digestAccessBaselineSchema } = await import("../../lib/notifications/digest-access");
    const p = { participantId: id(), dealId: id(), role: "lender", membershipId: null, inviteEpoch: null, grantedAt: at, continuousFrom: at, basis: "recorded" };
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), participants: [p, p] }).success).toBe(false);
    expect(digestAccessBaselineSchema.safeParse({ ...baseline(), participants: [{ ...p, role: "administrator" }] }).success).toBe(false);
  });
});
