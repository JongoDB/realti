import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { planEvents, planStepOrigins, stepDocuments, steps } from "@/lib/db/schema";
import { createDocument, attachDocument, detachDocument } from "@/lib/documents/commands";
import { generatePlan } from "@/lib/plans/generation";
import { updateStep, transitionStep, deleteStep } from "@/lib/steps/commands";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

describe("docs/specs/plan.md", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("refresh preserves confirmed Steps and archives reject every mutation", async () => {
    const f = await changesFixture();
    const actor = f.people.buyer;
    expect(await updateStep(actor, f.search.id, f.step.id, { title: "Our confirmed wording", reason: "Our follow-up", ownerRole: "partner", assignedUserId: f.people.partner })).toMatchObject({ ok: true });
    // Existing accepted evidence is fixture state until the new confirmation
    // command exists. Five calendar days after November 2 is November 7.
    const convention = { schemaVersion: 1, period: f.pack().rules[0].effect,
      inputs: { "events.contractEffective": { value: { on: "2026-11-02", at: null, zone: null }, provenance: "household_confirmed", asOf: "2026-11-12T12:00:00Z" } },
      propertyZone: "America/New_York", computedUtc: null, absoluteDate: null,
    };
    await f.db.update(steps).set({ dueOn: "2026-11-07", countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention }).where(eq(steps.id, f.step.id));
    const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id));
    await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.step.id, actorUserId: actor, actorRole: "buyer", event: "step.date_confirmed",
      payload: { contextKey: origin.contextKey, semanticKey: origin.semanticKey, newDate: "2026-11-07", newDerivation: { countsFromOn: "2026-11-02", countsFromKey: "contract_effective", periodDays: 5, dayBasis: "calendar", countingConvention: convention } },
    });
    expect(await transitionStep(f.people.partner, f.search.id, f.step.id, "complete", mutation())).toMatchObject({ ok: true });
    const doc = await createDocument(actor, f.search.id, { type: "buyer_agreement", title: "Our retained attachment" });
    expect(doc.ok).toBe(true);
    if (!doc.ok) throw new Error("Fixture document creation failed");
    expect(await attachDocument(actor, f.search.id, f.step.id, doc.documentId)).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const attachments = await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id));
    const old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
    expect(await generatePlan(actor, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect(await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id))).toEqual(attachments);
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === "PA.plan.review")).toHaveLength(1);

    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const readOnly = { ok: false, code: "step_read_only" };
    expect(await updateStep(actor, f.search.id, f.step.id, { title: "Attempted archive edit" })).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, {})).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, { ownerRole: "buyer", assignedUserId: actor })).toEqual(readOnly);
    expect(await updateStep(actor, f.search.id, f.step.id, { dueOn: "2026-12-01" })).toEqual(readOnly);
    for (const action of ["start", "complete", "reopen"] as const) expect(await transitionStep(actor, f.search.id, f.step.id, action, mutation())).toEqual(readOnly);
    expect(await attachDocument(actor, f.search.id, f.step.id, doc.documentId)).toEqual(readOnly);
    expect(await detachDocument(actor, f.search.id, f.step.id, doc.documentId)).toEqual(readOnly);
    expect(await deleteStep(actor, f.search.id, f.step.id)).toEqual({ ok: false, code: "generated_step_requires_removal" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
    expect(await f.db.select().from(stepDocuments).where(eq(stepDocuments.stepId, f.step.id))).toEqual(attachments);
  });
});
