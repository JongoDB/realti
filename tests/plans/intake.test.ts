import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { requirePlanAccess } from "../../lib/authz";
import { addressKey } from "../../lib/jurisdictions/model";
import { saveIntake, reportProfessionalConfirmation, intakeWithinLimit } from "../../lib/plans/intake";
import { confirmationStatement, INTAKE_LIMIT } from "../../lib/plans/model";
import { toRulesFacts } from "../../lib/state-rules/intake-adapter";
import { plans, homes, planEvents } from "../../lib/db/schema";
import { updatePlanFacts } from "../../lib/plans/commands";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

describe("docs/specs/plan.md — household facts intake (RLT-44)", () => {
  beforeEach(resetApp);

  it("every fact writer records provenance and unknown is not false", async () => {
    const { db, people, search } = await commandFixture();
    expect(await updatePlanFacts(people.partner, search.id, {
      financing_type: "cash", first_time_buyer: null, home_to_sell: false,
    })).toMatchObject({ ok: true });
    const [plan] = await db.select().from(plans);
    const intake = plan.facts.intake!;
    expect(intake).toBeDefined();
    expect(intake.household["household.financing"]).toMatchObject({
      value: "cash", provenance: "household_confirmed", recordedByUserId: people.partner,
    });
    expect(intake.household["household.financing"].asOf).toEqual(expect.any(String));
    expect(intake.household["household.homeToSell"].value).toBe(false);
    expect(intake.household["household.firstTimeBuyer"]).toBeUndefined();
    expect(plan.facts).not.toHaveProperty("first_time_buyer");
  });
});

describe("docs/specs/plan.md — sole writer, confirmation, size and events", () => {
  beforeEach(resetApp);
  const patch = (answers: Record<string, unknown>, extra = {}) => ({ mutationId: crypto.randomUUID(), answers, ...extra });

  it("normal saves and the former CORE caller use the same sole writer; clients cannot forge evidence", async () => {
    const f = await commandFixture();
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ "household.firstTimeBuyer": true }))).toMatchObject({ ok: true });
    expect(await updatePlanFacts(f.people.partner, f.search.id, { home_to_sell: false })).toMatchObject({ ok: true });
    const [stored] = await f.db.select().from(plans);
    expect(stored.facts.intake!.revision).toBe(2);
    expect(stored.facts.intake!.household["household.homeToSell"]).toMatchObject({ value: false, recordedByUserId: f.people.partner, provenance: "household_confirmed" });
    for (const answers of [{ "household.financing": { value: "cash", provenance: "professional_confirmed" } }, { "home.state": "PA" }, { "made.up": true }]) {
      expect(await saveIntake(f.people.buyer, f.search.id, patch(answers))).toEqual({ ok: false, code: "validation" });
    }
    expect(await saveIntake(f.people.buyer, f.search.id, { ...patch({}), actor: f.people.agent })).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.buyer, f.search.id, { ...patch({}), provenance: "census" })).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ toString: null }, { homeId: f.home.id, addressKey: addressKey(f.home) }))).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(planEvents)).filter(row => row.event === "plan.facts_saved")).toHaveLength(2);
  });

  it("clearing removes evidence and synchronized primitives without creating false", async () => {
    const f = await commandFixture();
    await updatePlanFacts(f.people.buyer, f.search.id, { first_time_buyer: true, home_to_sell: false });
    expect(await saveIntake(f.people.partner, f.search.id, patch({ "household.firstTimeBuyer": null }))).toMatchObject({ ok: true });
    const [stored] = await f.db.select().from(plans);
    expect(stored.facts).not.toHaveProperty("first_time_buyer");
    expect(stored.facts.intake!.household).not.toHaveProperty("household.firstTimeBuyer");
    expect(stored.facts.intake!.household["household.homeToSell"].value).toBe(false);
    expect(stored.facts.home_to_sell).toBe(false);
  });

  it("records professional confirmation as a separate household report and ordinary edits downgrade it", async () => {
    const f = await commandFixture();
    const report = { ...patch({ "household.financing": "cash" }), confirmation: { role: "lender", confirmedOn: "2026-01-01", statement: confirmationStatement } };
    expect(await reportProfessionalConfirmation(f.people.partner, f.search.id, report)).toMatchObject({ ok: true });
    const [before] = await f.db.select().from(plans);
    expect(before.facts.intake!.household["household.financing"]).toMatchObject({ provenance: "professional_confirmed", recordedByUserId: f.people.partner, professionalConfirmation: { role: "lender", confirmedOn: "2026-01-01" } });
    expect(await reportProfessionalConfirmation(f.people.lender, f.search.id, { ...report, mutationId: crypto.randomUUID() })).toEqual({ ok: false, code: "not_found" });
    for (const confirmation of [{ ...report.confirmation, role: "agent" }, { ...report.confirmation, confirmedOn: "2999-01-01" }, { ...report.confirmation, statement: "yes" }]) expect(await reportProfessionalConfirmation(f.people.buyer, f.search.id, { ...report, mutationId: crypto.randomUUID(), confirmation })).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ "household.financing": "conventional" }))).toMatchObject({ ok: true });
    const [after] = await f.db.select().from(plans);
    expect(after.facts.intake!.household["household.financing"]).toMatchObject({ provenance: "household_confirmed", recordedByUserId: f.people.buyer });
    expect(after.facts.intake!.household["household.financing"]).not.toHaveProperty("professionalConfirmation");
  });

  it("retains home and address scope, rejects stale addresses, and never transfers well/septic", async () => {
    const f = await commandFixture();
    const key = addressKey(f.home);
    const input = patch({ "home.well": true, "home.septic": false, "home.hoa": false, "home.condo": true }, { homeId: f.home.id, addressKey: key });
    expect(await saveIntake(f.people.buyer, f.search.id, input)).toMatchObject({ ok: true });
    let [stored] = await f.db.select().from(plans);
    expect(toRulesFacts(stored.facts, f.home)).toMatchObject({ "home.well": { value: true }, "home.septic": { value: false } });
    expect(stored.facts.intake!.homes[f.home.id][key]["home.septic"].value).toBe(false);
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ "home.well": false }))).toEqual({ ok: false, code: "validation" });
    const [changed] = await f.db.update(homes).set({ addressLine: "2 Main St" }).where(eq(homes.id, f.home.id)).returning();
    expect(toRulesFacts(stored.facts, changed)).not.toHaveProperty("home.well");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...input, mutationId: crypto.randomUUID() })).toEqual({ ok: false, code: "stale_context" });
    await updatePlanFacts(f.people.buyer, f.search.id, { well: true, septic: false, hoa_or_condo: true });
    [stored] = await f.db.select().from(plans);
    expect(toRulesFacts(stored.facts, changed)).not.toHaveProperty("home.septic");
    expect(stored.facts.well).toBe(true);
    expect(stored.facts.intake!.household["legacy.well"]).toMatchObject({ value: true, provenance: "household_confirmed" });
  });

  it("deduplicates mutation IDs before stale checks under the Plan lock, without changing the Plan context", async () => {
    const f = await commandFixture();
    const input = patch({ "home.well": false }, { homeId: f.home.id, addressKey: addressKey(f.home), expectedRevision: 0 });
    const result = await saveIntake(f.people.partner, f.search.id, input);
    expect(result).toEqual({ ok: true, revision: 1 });
    expect(await saveIntake(f.people.partner, f.search.id, { ...input, expectedRevision: 999 })).toEqual(result);
    const rows = (await f.db.select().from(planEvents)).filter(row => row.event === "plan.facts_saved");
    expect(rows).toHaveLength(1);
    const primary = rows[0];
    expect(primary.event).toBe("plan.facts_saved");
    expect(primary.mutationId).toBe(input.mutationId);
    expect(primary.parentEventId).toBeNull();
    expect(primary.payload.result).toEqual(result);
    expect(primary.payload.changes).toEqual([{ key: "home.well", scope: `home:${f.home.id}:${addressKey(f.home)}`, provenance: "household_confirmed", reported: false }]);
    expect(JSON.stringify(rows)).not.toContain('"value"');
    expect((await f.db.select().from(plans))[0].facts.intake!.contextHomeId).toBeNull();
    expect(await saveIntake(f.people.partner, f.search.id, patch({ "household.primaryResidence": true }, { expectedRevision: 0 }))).toEqual({ ok: false, code: "stale_revision" });
    expect((await f.db.select().from(planEvents)).filter(row => row.event === "plan.facts_saved")).toHaveLength(1);
  });

  it("accepts exactly 128 KiB, rejects the next UTF-8 byte without truncation, and preserves unrelated namespaces", async () => {
    const f = await commandFixture();
    await updatePlanFacts(f.people.buyer, f.search.id, { financing_type: "cash" });
    const [stored] = await f.db.select().from(plans);
    const intake = stored.facts.intake!;
    const proposed = structuredClone(intake);
    proposed.revision++;
    proposed.targetMoveOn = "2027-02-01";
    // Retained household input contributes to the cap too; metadata is not free.
    proposed.household["legacy.padding"] = { value: "", provenance: "household_confirmed", asOf: "2026-01-01T00:00:00.000Z", recordedByUserId: f.people.buyer };
    const remaining = INTAKE_LIMIT - Buffer.byteLength(JSON.stringify(proposed));
    proposed.household["legacy.padding"].value = "é" + "x".repeat(remaining - 2);
    expect(Buffer.byteLength(JSON.stringify(proposed))).toBe(INTAKE_LIMIT);
    expect(intakeWithinLimit(proposed)).toBe(true);
    const original = { ...stored.facts, futureNamespace: { keep: true }, intake: { ...proposed, revision: intake.revision, targetMoveOn: null } };
    await f.db.update(plans).set({ facts: original }).where(eq(plans.id, stored.id));
    expect(await saveIntake(f.people.buyer, f.search.id, patch({}, { targetMoveOn: "2027-02-01" }))).toEqual({ ok: true, revision: proposed.revision });
    const [exact] = await f.db.select().from(plans);
    expect(exact.facts).toMatchObject({ futureNamespace: { keep: true } });
    expect(Buffer.byteLength(JSON.stringify(exact.facts.intake))).toBe(INTAKE_LIMIT);
    const tooBig = structuredClone(exact.facts.intake!);
    tooBig.household["legacy.padding"].value += "x";
    expect(intakeWithinLimit(tooBig)).toBe(false);
    await f.db.update(plans).set({ facts: { ...exact.facts, intake: tooBig } }).where(eq(plans.id, stored.id));
    expect(await saveIntake(f.people.buyer, f.search.id, patch({}, { targetMoveOn: "2027-02-02" }))).toEqual({ ok: false, code: "intake_too_large" });
    const [rejected] = await f.db.select().from(plans);
    expect(rejected.facts.intake).toEqual(tooBig);
    expect((await f.db.select().from(planEvents)).filter(row => row.event === "plan.facts_saved")).toHaveLength(2);
  });

  it("keeps raw facts, recorder metadata and target dates household-only", async () => {
    const f = await commandFixture();
    await saveIntake(f.people.buyer, f.search.id, patch({ "household.primaryResidence": true }, { targetMoveOn: "2027-02-01" }));
    const household = await requirePlanAccess(f.people.partner, f.search.id);
    expect(household).toMatchObject({ ok: true, plan: { facts: { intake: { targetMoveOn: "2027-02-01" } } } });
    const agent = await requirePlanAccess(f.people.agent, f.search.id);
    expect(agent.ok).toBe(true);
    expect(JSON.stringify(agent)).not.toMatch(/facts|targetMoveOn|recordedByUserId|primaryResidence/);
    expect(await requirePlanAccess(f.people.family, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await saveIntake(f.people.agent, f.search.id, patch({}))).toEqual({ ok: false, code: "forbidden" });
  });
});
