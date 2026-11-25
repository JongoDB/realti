import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ getSession: vi.fn(), schedule: vi.fn(), undo: vi.fn(), revalidatePath: vi.fn(), confirm: vi.fn(), requestMagicLink: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: f.revalidatePath }));
vi.mock("../../lib/auth", () => ({ getSession: f.getSession, requestMagicLink: f.requestMagicLink }));
vi.mock("../../lib/members", () => ({ leaveSearch: vi.fn(), renameSearch: vi.fn() }));
vi.mock("../../lib/account/passkeys", () => ({ confirmWithCode: f.confirm }));
vi.mock("../../lib/data-rights/deletion", () => ({ scheduleSearchDeletion: f.schedule, undoSearchDeletion: f.undo }));
import { scheduleSearchDeletionAction, undoSearchDeletionAction, confirmDeletionCodeAction, sendDeletionConfirmCodeAction } from "../../app/s/[searchId]/settings/actions";

const searchId = "c0d0e00f-0000-4000-8000-000000000001";
const mutationId = "c0d0e00f-0000-4000-8000-000000000002";
const createdAt = new Date("2026-11-24T10:00:00Z");
describe("docs/specs/data-rights.md · search deletion action boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    f.getSession.mockResolvedValue({ user: { id: "session-user", email: "member@example.com" }, session: { createdAt } });
    f.schedule.mockResolvedValue({ ok: true, requestId: "request", requestedAt: createdAt, purgeAfter: new Date("2026-12-01T10:00:00Z") });
    f.undo.mockResolvedValue({ ok: true });
    f.requestMagicLink.mockResolvedValue({ ok: true, code: "check_email" });
  });
  it("supplies identity and session creation from server auth, preserves confirmation and mutation", async () => {
    const result = await scheduleSearchDeletionAction(searchId, " Typed name ", mutationId);
    expect(result.ok).toBe(true);
    expect(f.schedule).toHaveBeenCalledExactlyOnceWith({ userId: "session-user", sessionCreatedAt: createdAt }, searchId, " Typed name ", mutationId);
    expect(f.revalidatePath.mock.calls).toEqual([[`/s/${searchId}`, "layout"], ["/"]]);
  });
  it("passes an absent session as null and preserves domain denial", async () => {
    f.getSession.mockResolvedValue(null);
    f.schedule.mockResolvedValue({ ok: false, code: "unauthenticated" });
    expect(await scheduleSearchDeletionAction(searchId, "name", mutationId)).toEqual({ ok: false, code: "unauthenticated" });
    expect(f.schedule).toHaveBeenCalledWith(null, searchId, "name", mutationId);
    expect(f.revalidatePath).not.toHaveBeenCalled();
  });
  it.each(["reauth_required", "confirmation_mismatch", "not_found", "forbidden", "validation", "deletion_disabled", "undone"])("keeps %s visible without refresh", async code => {
    f.schedule.mockResolvedValue({ ok: false, code });
    expect(await scheduleSearchDeletionAction(searchId, "name", mutationId)).toEqual({ ok: false, code });
    expect(f.revalidatePath).not.toHaveBeenCalled();
  });
  it("undo is available when scheduling is disabled and uses the server actor", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    try {
      expect(await undoSearchDeletionAction(searchId)).toEqual({ ok: true });
      expect(f.undo).toHaveBeenCalledExactlyOnceWith({ userId: "session-user", sessionCreatedAt: createdAt }, searchId);
      expect(f.revalidatePath.mock.calls).toEqual([[`/s/${searchId}`, "layout"], ["/"]]);
    } finally { vi.unstubAllEnvs(); }
  });
  it("a rejected late undo cannot claim success", async () => {
    f.undo.mockResolvedValue({ ok: false, code: "deletion_too_late" });
    expect(await undoSearchDeletionAction(searchId)).toEqual({ ok: false, code: "deletion_too_late" });
    expect(f.revalidatePath).not.toHaveBeenCalled();
  });
  it("email reauthentication sends only to the current session address and returns to this search", async () => {
    expect(await sendDeletionConfirmCodeAction(searchId)).toEqual({ ok: true });
    expect(f.requestMagicLink).toHaveBeenCalledWith(expect.objectContaining({ email: "member@example.com", callbackUrl: `/s/${searchId}/settings` }));
  });
  it("does not claim a code was sent when existing sign-in denies admission", async () => {
    f.requestMagicLink.mockResolvedValue({ ok: false, code: "no_access" });
    expect(await sendDeletionConfirmCodeAction(searchId)).toEqual({ ok: false, code: "no_access" });
  });
  it.each([
    { ok: false, code: "auth_rate", retryAfter: 61 },
    { ok: false, code: "limit_unavailable" },
  ])("preserves $code feedback and retry metadata for deletion confirmation (docs/specs/ci-hardening.md RLT-30)", async failure => {
    f.requestMagicLink.mockResolvedValue(failure);
    f.confirm.mockResolvedValue(failure);
    expect(await sendDeletionConfirmCodeAction(searchId)).toEqual(failure);
    expect(await confirmDeletionCodeAction(searchId, "123456")).toEqual(failure);
    expect(f.confirm).toHaveBeenCalledWith(expect.any(Headers), "123456");
    expect(f.schedule).not.toHaveBeenCalled();
  });
  it("code transport failure preserves the existing CodeForm fallback", async () => {
    f.confirm.mockRejectedValueOnce(new Error("fixture transport"));
    expect(await confirmDeletionCodeAction(searchId, "482913")).toEqual({ ok: false, code: null });
  });
  it("successful code confirmation returns to deletion controls without scheduling", async () => {
    f.confirm.mockResolvedValue({ ok: true });
    await expect(confirmDeletionCodeAction(searchId, "482913")).rejects.toThrow("NEXT_REDIRECT");
    expect(f.confirm).toHaveBeenCalledWith(expect.any(Headers), "482913");
    expect(f.schedule).not.toHaveBeenCalled();
  });
});
