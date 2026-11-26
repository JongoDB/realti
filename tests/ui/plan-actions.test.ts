import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ session: vi.fn(), review: vi.fn(), adopt: vi.fn(), keep: vi.fn(), remove: vi.fn(), confirm: vi.fn(), read: vi.fn(), detail: vi.fn(), present: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: f.revalidate }));
vi.mock("../../lib/auth", () => ({ getSession: f.session }));
vi.mock("../../lib/plans/review", () => ({ reviewPlanChange: f.review, adoptPlanProposal: f.adopt, keepPlanProposal: f.keep, removePlanStep: f.remove }));
vi.mock("../../lib/plans/dates", () => ({ confirmStepDate: f.confirm, readStepDateProposal: f.read }));
vi.mock("../../lib/plans/screen", () => ({ readPlanStepDetail: f.detail, presentPlanDateProposal: f.present }));
describe("docs/specs/plan.md · Plan action boundary", () => {
  beforeEach(() => { vi.clearAllMocks(); f.session.mockResolvedValue({ user: { id: "server-actor" } }); });
  it("gets current identity on every mutation and preserves the domain fence denial", async () => {
    const a = await import("../../app/s/[searchId]/plan/review-actions");
    f.review.mockResolvedValue({ ok: false, code: "not_found" });
    const input = { mutationId: "nonce", expectedReviewHash: "hash", choice: "keep" };
    expect(await a.reviewPlanChangeAction("search", "step", input)).toEqual({ ok: false, code: "not_found" });
    expect(f.review).toHaveBeenCalledExactlyOnceWith("server-actor", "search", "step", input);
    expect(f.revalidate).not.toHaveBeenCalled();
  });
  it("revalidates only successful mutations and never accepts an actor argument", async () => {
    const a = await import("../../app/s/[searchId]/plan/review-actions");
    for (const [command, domain] of [[a.adoptPlanProposalAction, f.adopt], [a.keepPlanProposalAction, f.keep]] as const) {
      domain.mockResolvedValue({ ok: true });
      await command("search", { mutationId: "nonce" });
      expect(domain).toHaveBeenCalledWith("server-actor", "search", { mutationId: "nonce" });
    }
    expect(f.revalidate).toHaveBeenCalledWith("/s/search/plan", "layout");
  });
  it("does not return fresh date consent when the Step changed between the two authorized reads", async () => {
    const a = await import("../../app/s/[searchId]/plan/review-actions");
    f.detail.mockResolvedValue({ ok: true, completion: { version: "old" }, row: { title: "old" } });
    f.read.mockResolvedValue({ ok: true, expectedVersion: "new" });
    expect(await a.readDateConfirmationAction("search", "step")).toEqual({ ok: false, code: "stale_step" });
    expect(f.present).not.toHaveBeenCalled();
  });
  it("checks access before returning any date or recorded success", async () => {
    const a = await import("../../app/s/[searchId]/plan/review-actions");
    f.session.mockResolvedValue(null);
    expect(await a.confirmStepDateAction("search", "step", {})).toEqual({ ok: false, code: "unauthenticated" });
    expect(f.confirm).not.toHaveBeenCalled();
  });
  it("projects the fresh proposal using exact calendar metadata without returning raw inputs or unused detail", async () => {
    const a = await import("../../app/s/[searchId]/plan/review-actions");
    const calendar = { calendarId: "published-calendar", version: 7, coverageStart: "2026-01-01", coverageEnd: "2027-12-31" };
    const proposal = { inputHash: "guard", privateInputs: "PRIVATE-INPUT" };
    const date = { kind: "proposed", on: "2026-11-07", derivation: [] };
    f.detail.mockResolvedValue({ ok: true, completion: { version: "current" }, row: { title: "Step", source: { kind: "state_rule" }, assignedUserId: "PRIVATE-ACCOUNT" }, dateCalendar: calendar });
    f.read.mockResolvedValue({ ok: true, expectedVersion: "current", eligible: true, expectedProposalHash: "guard", proposal, questions: [] });
    f.present.mockReturnValue(date);
    const result = await a.readDateConfirmationAction("search", "step");
    expect(f.present).toHaveBeenCalledExactlyOnceWith(proposal, [], calendar);
    expect(result).toMatchObject({ ok: true, title: "Step", date, expectedProposalHash: "guard" });
    expect(JSON.stringify(result)).not.toContain("PRIVATE-");
    expect(f.revalidate).not.toHaveBeenCalled();
  });
});
