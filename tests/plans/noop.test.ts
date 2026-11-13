import { beforeEach, describe, expect, it } from "vitest";
import { addressKey } from "../../lib/jurisdictions/model";
import { plans, planEvents } from "../../lib/db/schema";
import { ensurePlan, updatePlanFacts } from "../../lib/plans/commands";
import { saveIntake } from "../../lib/plans/intake";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

const patch = (answers: Record<string, unknown>, extra = {}) => ({ mutationId: crypto.randomUUID(), answers, ...extra });
describe("docs/specs/plan.md — intake no-op saves", () => {
  beforeEach(resetApp);
  it("empty saves leave revision, timestamps and events unchanged so the partner can save", async () => {
    const f = await commandFixture();
    await ensurePlan(f.search.id);
    const before = await f.db.select().from(plans);
    expect(await saveIntake(f.people.buyer, f.search.id, patch({}, { expectedRevision: 0 }))).toEqual({ ok: true, revision: 0 });
    expect(await f.db.select().from(plans)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual([]);
    expect(await saveIntake(f.people.partner, f.search.id, patch({ "household.homeToSell": false }, { expectedRevision: 0 }))).toEqual({ ok: true, revision: 1 });
    const after = await f.db.select().from(plans);
    const events = await f.db.select().from(planEvents);
    expect(await updatePlanFacts(f.people.buyer, f.search.id, {})).toEqual({ ok: true, revision: 1 });
    expect(await saveIntake(f.people.partner, f.search.id, patch({}, { expectedRevision: 0 }))).toEqual({ ok: false, code: "stale_revision" });
    expect(await f.db.select().from(plans)).toEqual(after);
    expect(await f.db.select().from(planEvents)).toEqual(events);
  });
  it("saving an unchanged move preference creates no new evidence or event", async () => {
    const f = await commandFixture();
    await saveIntake(f.people.buyer, f.search.id, patch({}, { targetMoveOn: "2027-01-01" }));
    const before = await f.db.select().from(plans);
    const events = await f.db.select().from(planEvents);
    expect(await saveIntake(f.people.partner, f.search.id, patch({}, { targetMoveOn: "2027-01-01" }))).toEqual({ ok: true, revision: 1 });
    expect(await f.db.select().from(plans)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual(events);
  });
  it("clearing already unknown household, home and legacy answers writes nothing", async () => {
    const f = await commandFixture();
    await ensurePlan(f.search.id);
    const before = await f.db.select().from(plans);
    const scope = { homeId: f.home.id, addressKey: addressKey(f.home), expectedRevision: 0 };
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ "household.firstTimeBuyer": null, "home.well": null }, scope))).toEqual({ ok: true, revision: 0 });
    expect(await updatePlanFacts(f.people.partner, f.search.id, { first_time_buyer: null, well: null })).toEqual({ ok: true, revision: 0 });
    expect(await f.db.select().from(plans)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });

});
