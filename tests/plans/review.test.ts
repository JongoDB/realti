import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { plans, planEvents } from "../../lib/db/schema";
import { updatePlanFacts } from "../../lib/plans/commands";
import { saveIntake, reportProfessionalConfirmation } from "../../lib/plans/intake";
import { deleteHome } from "../../lib/homes/commands";
import { confirmationStatement } from "../../lib/plans/model";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

const patch = (answers: Record<string, unknown>, extra = {}) => ({ mutationId: crypto.randomUUID(), answers, ...extra });

describe("docs/specs/plan.md — independent review regressions", () => {
  beforeEach(resetApp);

  it("unreadable stored intake makes every writer fail closed without losing answers or revision", async () => {
    const f = await commandFixture();
    await updatePlanFacts(f.people.buyer, f.search.id, { financing_type: "cash", home_to_sell: false });
    const [plan] = await f.db.select().from(plans);
    const unreadable = { ...plan.facts, intake: { ...plan.facts.intake, futureField: "private saved content" } };
    await f.db.execute(sql`update plans set facts=${JSON.stringify(unreadable)}::jsonb where id=${plan.id}`);
    const beforeEvents = await f.db.select().from(planEvents);
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const commands = [
        () => saveIntake(f.people.partner, f.search.id, patch({ "household.primaryResidence": true })),
        () => updatePlanFacts(f.people.buyer, f.search.id, { first_time_buyer: true }),
        () => reportProfessionalConfirmation(f.people.partner, f.search.id, { ...patch({ "household.financing": "va" }), confirmation: { role: "lender", confirmedOn: "2026-01-01", statement: confirmationStatement } }),
      ];
      for (const command of commands) {
        expect(await command()).toEqual({ ok: false, code: "intake_unreadable" });
        expect((await f.db.select().from(plans))[0].facts).toEqual(unreadable);
        expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
      }
      expect(output.mock.calls.map(call => JSON.parse(String(call[0])))).toEqual(Array.from({ length: 3 }, () => expect.objectContaining({ event: "plan.failed", code: "intake_unreadable" })));
      expect(JSON.stringify(output.mock.calls)).not.toContain("private saved content");
    } finally { output.mockRestore(); }
  });

  it.each(["core", "intake"])("deleting the context home does not break %s household saves", async entry => {
    const f = await commandFixture();
    await updatePlanFacts(f.people.buyer, f.search.id, { financing_type: "cash" });
    const [plan] = await f.db.select().from(plans);
    await f.db.update(plans).set({ facts: { ...plan.facts, intake: { ...plan.facts.intake!, contextHomeId: f.home.id } } }).where(eq(plans.id, plan.id));
    expect(await deleteHome(f.people.buyer, f.search.id, f.home.id)).toMatchObject({ ok: true });
    const result = entry === "core"
      ? await updatePlanFacts(f.people.partner, f.search.id, { first_time_buyer: false })
      : await saveIntake(f.people.partner, f.search.id, patch({ "household.firstTimeBuyer": false }));
    expect(result).toMatchObject({ ok: true });
    const [saved] = await f.db.select().from(plans);
    expect(saved.facts.intake!.contextHomeId).toBeNull();
    expect(saved.facts.intake!.household["household.firstTimeBuyer"].value).toBe(false);
    expect((await f.db.select().from(planEvents)).every(row => ["plan.facts_saved", "plan.steps_generated"].includes(row.event))).toBe(true);
  });

});
