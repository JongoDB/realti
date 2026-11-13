import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getSession } from "../../lib/auth";
import { revalidatePath } from "next/cache";
import { transitionStepAction } from "../../lib/plans/completion-actions";
import { readStepCompletion } from "../../lib/plans/completion";
import { createStep } from "../../lib/steps/commands";
import { memberships, planEvents } from "../../lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

vi.mock("../../lib/auth", async original => ({ ...await original<typeof import("../../lib/auth")>(), getSession: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
describe("docs/specs/plan.md — completion Server Actions", () => {
  beforeEach(async () => { await resetApp(); vi.mocked(getSession).mockReset(); vi.mocked(revalidatePath).mockReset(); });
  it("derives the actual actor from session and revalidates only successful writes", async () => {
    const f = await commandFixture();
    const created = await createStep(f.people.buyer, f.search.id, { title: "Lender work", reason: "Discuss", ownerRole: "lender", domain: "financing" });
    if (!created.ok) throw new Error(created.code);
    const read = await readStepCompletion(f.people.partner, f.search.id, created.stepId);
    if (!read.ok) throw new Error(read.code);
    const input = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: read.view.version, note: "Called the lender" };
    vi.mocked(getSession).mockResolvedValue(null);
    expect(await transitionStepAction(f.search.id, created.stepId, input)).toEqual({ ok: false, code: "unauthenticated" });
    vi.mocked(getSession).mockResolvedValue({ user: { id: f.people.partner } } as Awaited<ReturnType<typeof getSession>>);
    expect(await transitionStepAction(f.search.id, created.stepId, { ...input, completedByUserId: f.people.agent })).toEqual({ ok: false, code: "validation" });
    expect(await transitionStepAction(f.search.id, created.stepId, { ...input, expectedVersion: "stale" })).toEqual({ ok: false, code: "stale_step" });
    for (const [searchId, stepId] of [["not-a-uuid", created.stepId], [f.search.id, "not-a-uuid"]]) {
      expect(await transitionStepAction(searchId, stepId, input)).toEqual({ ok: false, code: "validation" });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await transitionStepAction(f.search.id, created.stepId, input)).toMatchObject({ ok: true, view: { status: "done", history: [{ actorRole: "partner", note: "Called the lender" }] } });
    expect(revalidatePath).toHaveBeenCalledWith(`/s/${f.search.id}/plan`, "layout");
    expect((await f.db.select().from(planEvents))[0].actorUserId).toBe(f.people.partner);
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    vi.mocked(revalidatePath).mockClear();
    expect(await transitionStepAction(f.search.id, created.stepId, input)).toEqual({ ok: false, code: "not_found" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
