import { beforeEach, describe, expect, it } from "vitest";
import { generatePlan } from "@/lib/plans/generation";
import { reportProfessionalConfirmation, saveIntake, usePlanHome } from "@/lib/plans/intake";
import { confirmationStatement } from "@/lib/plans/model";
import { addressKey } from "@/lib/jurisdictions/model";
import { planEvents, plans } from "@/lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — actor and command mutation identity", () => {
  beforeEach(resetApp);
  it("replays Build only for the original actor and command before stale checks", async () => {
    const f = await commandFixture();
    const input = { mutationId: crypto.randomUUID(), expectedRevision: 0 };
    const result = await generatePlan(f.people.buyer, f.search.id, input);
    expect(await generatePlan(f.people.buyer, f.search.id, { ...input, expectedRevision: 999 })).toEqual(result);
    expect(await generatePlan(f.people.partner, f.search.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await generatePlan(f.people.buyer, f.search.id, input, "refresh")).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.buyer, f.search.id, { ...input, answers: { "household.homeToSell": true } })).toEqual({ ok: false, code: "validation" });
    expect(await usePlanHome(f.people.buyer, f.search.id, { ...input, homeId: f.home.id, addressKey: addressKey(f.home) })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(planEvents)).toHaveLength(1);
  });
  it("intake does not replay a different actor, professional report, or context command", async () => {
    const f = await commandFixture();
    const input = { mutationId: crypto.randomUUID(), expectedRevision: 0, answers: { "household.financing": "cash" } };
    const result = await saveIntake(f.people.buyer, f.search.id, input);
    expect(await saveIntake(f.people.buyer, f.search.id, { ...input, expectedRevision: 999 })).toEqual(result);
    const before = await f.db.select().from(plans);
    expect(await saveIntake(f.people.partner, f.search.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await reportProfessionalConfirmation(f.people.buyer, f.search.id, { ...input, confirmation: { role: "lender", confirmedOn: "2026-11-01", statement: confirmationStatement } })).toEqual({ ok: false, code: "validation" });
    expect(await usePlanHome(f.people.buyer, f.search.id, { mutationId: input.mutationId, homeId: f.home.id, addressKey: addressKey(f.home) })).toEqual({ ok: false, code: "validation" });
    expect(await generatePlan(f.people.buyer, f.search.id, { mutationId: input.mutationId })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(plans)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toHaveLength(1);
  });
});
