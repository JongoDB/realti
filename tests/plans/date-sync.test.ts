import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, planStepOrigins, statePackReleases, steps } from "@/lib/db/schema";
import { addressKey } from "@/lib/jurisdictions/model";
import { confirmStepDate, readStepDateProposal } from "@/lib/plans/dates";
import { generatePlan } from "@/lib/plans/generation";
import { saveIntake } from "@/lib/plans/intake";
import { hash } from "@/lib/plans/proposals";
import { readPlanChanges } from "@/lib/plans/review";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { changesFixture, mutation } from "./changes-fixtures";

async function saveAnchor(f: Awaited<ReturnType<typeof changesFixture>>, on: string) {
  const pack = f.pack();
  await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
  expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home),
    answers: { "events.contractEffective": { on, at: null, zone: null } },
  })).toMatchObject({ ok: true });
}

describe("docs/specs/plan.md — public generation date integration", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("intake updates the unconfirmed origin proposal without writing an operative date", async () => {
    const f = await changesFixture();
    await saveAnchor(f, "2026-11-02");
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    expect(origin.dateProposal).toMatchObject({ on: "2026-11-07", ruleVersion: "1" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toMatchObject({ dueOn: null, countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null });
    await saveAnchor(f, "2026-11-03");
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0].dateProposal).toMatchObject({ on: "2026-11-08" });
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    if (!review.ok) throw new Error("Fixture review failed");
    expect(review.changes.some(change => change.stepId === f.step.id)).toBe(false);
  });

  it("keeps an unchanged proposal and its history byte-identical across a calendar day", async () => {
    const f = await changesFixture();
    await saveAnchor(f, "2026-11-02");
    const [before] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    const events = await f.db.select().from(planEvents);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 86400000);
    const logs = captureLogStreams();
    try {
      expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
      expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(before);
      expect(await f.db.select().from(planEvents)).toEqual(events);
      expect(logs.lines()).toEqual([]);
    } finally { logs.restore(); }
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    if (!review.ok) throw new Error("Fixture review failed");
    expect(review.changes.some(change => change.stepId === f.step.id)).toBe(false);
  });

  it("records a refreshed-proposal receipt without claiming a new Step was created", async () => {
    const f = await changesFixture();
    await saveAnchor(f, "2026-11-02");
    const [before] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    const [step] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const pack = f.pack(), verifiedAt = new Date().toISOString();
    f.setPack({ ...pack, rules: pack.rules.map(rule => ({ ...rule, status: "Confirmed", lastVerifiedAt: verifiedAt,
      reviewer: { userId: "fixture-reviewer", displayName: "Fixture reviewer", confirmedAt: verifiedAt, basis: "Synthetic checked evidence" },
    })) });
    const logs = captureLogStreams();
    try {
      const input = mutation();
      const result = await generatePlan(f.people.buyer, f.search.id, input, "refresh");
      expect(result.ok).toBe(true);
      const [after] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
      expect(after.dateProposal?.on).toBe("2026-11-07");
      expect(after.dateProposal?.inputHash).not.toBe(before.dateProposal?.inputHash);
      const receipts = await f.db.select().from(planEvents).where(eq(planEvents.mutationId, input.mutationId));
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toMatchObject({ actorUserId: f.people.buyer, payload: { command: "refresh", result, stepIds: [f.step.id], fields: ["dateProposal"] } });
      const diagnostics = logs.lines().map(line => JSON.parse(line)).filter(line => line.event === "plan.steps_generated");
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ count: 0, refreshedCount: 1 });
      const events = await f.db.select().from(planEvents), lines = logs.lines();
      expect(await generatePlan(f.people.partner, f.search.id, input, "refresh")).toEqual({ ok: false, code: "validation" });
      expect(await generatePlan(f.people.buyer, f.search.id, { ...input, expectedRevision: 999 }, "refresh")).toEqual(result);
      expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
      expect(await f.db.select().from(planEvents)).toEqual(events);
      expect(logs.lines()).toEqual(lines);
      expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(step);
    } finally { logs.restore(); }
  });

  it("intake preserves a confirmed Step and accepted derivation while changed anchors open review", async () => {
    const f = await changesFixture();
    await saveAnchor(f, "2026-11-02");
    const date = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!date.ok || !date.expectedProposalHash) throw new Error("Fixture date missing");
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: date.expectedVersion, expectedProposalHash: date.expectedProposalHash })).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const [accepted] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    await saveAnchor(f, "2026-11-04");
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toEqual(accepted);
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    if (!review.ok) throw new Error("Fixture review failed");
    expect(review.changes.some(change => change.stepId === f.step.id)).toBe(true);
  });
});
