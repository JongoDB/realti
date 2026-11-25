import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { homes, memberships, planEvents, planStepOrigins, searches, steps } from "@/lib/db/schema";
import { readStepCompletion } from "@/lib/plans/completion";
import { transitionStep, updateStep } from "@/lib/steps/commands";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { changesFixture, mutation } from "./changes-fixtures";

async function version(f: Awaited<ReturnType<typeof changesFixture>>) {
  const view = await readStepCompletion(f.people.partner, f.search.id, f.step.id);
  if (!view.ok) throw new Error(view.code);
  return view.view.version;
}

describe("docs/specs/plan.md — current authorization before receipts, receipts before archive state", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(["superseded", "dismissed", "earlier", "inactive_context"])("replays recorded edit/completion without writes after %s, but denies new nonces", async state => {
    const f = await changesFixture();
    const edit = { ...mutation(), expectedVersion: await version(f) };
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { title: "Household edit" }, edit)).toMatchObject({ ok: true });
    const completion = { ...mutation(), note: "Reviewed with our professional" };
    const completed = await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", completion);
    expect(completed).toMatchObject({ ok: true });
    if (state === "inactive_context") await f.db.update(homes).set({ addressLine: "Changed address" }).where(eq(homes.id, f.home.id));
    else await f.db.update(planStepOrigins).set(state === "superseded" ? { supersededAt: new Date() } : state === "dismissed" ? { dismissedAt: new Date() } : { earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const before = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const beforeEvents = await f.db.select().from(planEvents);
    const logged = captureLogStreams();
    try {
      expect(await updateStep(f.people.partner, f.search.id, f.step.id, { title: "Household edit" }, edit)).toMatchObject({ ok: true });
      expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", completion)).toEqual(completed);
      expect(await updateStep(f.people.buyer, f.search.id, f.step.id, {}, edit)).toEqual({ ok: false, code: "validation" });
      expect(await transitionStep(f.people.buyer, f.search.id, f.step.id, "complete", completion)).toEqual({ ok: false, code: "validation" });
      expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "start", completion)).toEqual({ ok: false, code: "validation" });
      expect(await updateStep(f.people.partner, f.search.id, f.step.id, {}, { mutationId: completion.mutationId, expectedVersion: "stale" })).toEqual({ ok: false, code: "validation" });
      expect(await updateStep(f.people.partner, f.search.id, f.step.id, { title: "New edit" }, { ...mutation(), expectedVersion: "stale" })).toEqual({ ok: false, code: "step_read_only" });
      expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "reopen", mutation())).toEqual({ ok: false, code: "step_read_only" });
      expect(logged.stdout).not.toHaveBeenCalled();
      expect(logged.stderr).not.toHaveBeenCalled();
      expect(logged.lines()).toEqual([]);
      expect(await f.db.select().from(steps).where(eq(steps.id, f.step.id))).toEqual(before);
      expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
    } finally { logged.restore(); }
  });

  it.each(["fenced", "revoked"])("never exposes an old receipt to a currently %s actor", async state => {
    const f = await changesFixture();
    const input = { ...mutation(), note: "Reviewed" };
    expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", input)).toMatchObject({ ok: true });
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    if (state === "fenced") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    else await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    const beforeEvents = await f.db.select().from(planEvents);
    expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", input)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
  });

  it("requires current assignment before professional receipt replay", async () => {
    const f = await changesFixture();
    await updateStep(f.people.buyer, f.search.id, f.step.id, { ownerRole: "agent", assignedUserId: f.people.agent });
    const input = mutation();
    expect(await transitionStep(f.people.agent, f.search.id, f.step.id, "complete", input)).toMatchObject({ ok: true });
    await updateStep(f.people.buyer, f.search.id, f.step.id, { assignedUserId: null });
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await transitionStep(f.people.agent, f.search.id, f.step.id, "complete", input)).toEqual({ ok: false, code: "forbidden" });
  });
});
