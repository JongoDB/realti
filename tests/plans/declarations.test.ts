import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { homes, plans, statePackReleases } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { saveIntake, reportProfessionalConfirmation } from "../../lib/plans/intake";
import { confirmationStatement } from "../../lib/plans/model";
import { readIntakeView, relevantIntakeKeys } from "../../lib/plans/read";
import { fieldValue } from "../../lib/plans/action-input";
import { taxPack, paPack, citation, confirmed } from "../fixtures/state-packs/builders";
import { statePackSchema } from "../../lib/state-rules/model";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

async function fixture() {
  const f = await commandFixture();
  await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia County", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, f.home.id));
  const pack = taxPack();
  pack.facts.push({ key: "terms.reportedCondition", type: "boolean", label: "Reported condition", askRole: "agent" });
  await f.db.insert(statePackReleases).values({ state: "PA", release: 1, schemaVersion: 1, fixtureOnly: false, pack: statePackSchema.parse(pack), contentHash: "a".repeat(64) });
  return f;
}

describe("docs/specs/plan.md — RULES declarations and household reads", () => {
  beforeEach(resetApp);
  it("validates generic declared bounds and events, preserves zero/false, and requires the separate report for tax attestations", async () => {
    const f = await fixture();
    const patch = (answers: Record<string, unknown>) => ({ mutationId: crypto.randomUUID(), contextHomeId: f.home.id, addressKey: addressKey(f.home), answers });
    expect(await saveIntake(f.people.buyer, f.search.id, patch({ "money.consideration": 0, "terms.reportedCondition": false, "events.closing": { on: "2027-01-01", at: null, zone: null } }))).toMatchObject({ ok: true });
    for (const answers of [{ "money.consideration": -1 }, { "money.unknown": 0 }, { "terms.stateBuyerBps": 10001 }, { "events.closing": { on: "2027-02-30", at: null, zone: null } }, { "taxAttestations.firstTime": "eligible" }, { "home.timeZone": "America/New_York" }]) expect(await saveIntake(f.people.buyer, f.search.id, patch(answers))).toEqual({ ok: false, code: "validation" });
    const report = { ...patch({ "taxAttestations.firstTime": "eligible" }), confirmation: { role: "attorney", confirmedOn: "2026-01-01", statement: confirmationStatement } };
    expect(await reportProfessionalConfirmation(f.people.partner, f.search.id, report)).toMatchObject({ ok: true });
    expect(await reportProfessionalConfirmation(f.people.partner, f.search.id, { ...report, mutationId: crypto.randomUUID(), confirmation: { ...report.confirmation, role: "lender" } })).toEqual({ ok: false, code: "validation" });
    expect(await saveIntake(f.people.partner, f.search.id, patch({ "taxAttestations.firstTime": "unknown" }))).toMatchObject({ ok: true });
    const [stored] = await f.db.select().from(plans);
    const answers = stored.facts.intake!.homes[f.home.id][addressKey(f.home)];
    expect(answers["taxAttestations.firstTime"]).toBeUndefined();
    expect(answers["money.consideration"].value).toBe(0);
    expect(answers["terms.reportedCondition"].value).toBe(false);
    expect(stored.facts.intake!.household["events.closing"]).toBeUndefined();
  });
  it("reads legacy searches without creating Plans and gives professionals no raw facts or target dates", async () => {
    const f = await commandFixture();
    const view = await readIntakeView(f.people.partner, f.search.id);
    expect(view).toMatchObject({ ok: true, household: true, revision: 0, home: null });
    expect(await f.db.select().from(plans)).toHaveLength(0);
    expect(await readIntakeView(f.people.agent, f.search.id)).toEqual({ ok: true, household: false, basis: "Based on confirmed purchase facts" });
    expect(await readIntakeView(f.people.family, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await readIntakeView(f.people.other, f.search.id)).toEqual({ ok: false, code: "not_found" });
  });
  it("does not coerce malformed number or boolean form input into a cleared or false answer", () => {
    expect(fieldValue({ key: "money.any", type: "money", label: "Any", askRole: "title" }, "nope")).toBe("nope");
    expect(fieldValue({ key: "terms.any", type: "boolean", label: "Any", askRole: "agent" }, "nope")).toBe("nope");
  });
});


describe("docs/specs/plan.md — relevant RULES intake questions", () => {
  it("does not ask for a property zone already supplied by the reviewed county table", () => {
    const raw = paPack();
    raw.rules[0].effect = { ...(raw.rules[0].effect as object), cutoff: "17:00:00" };
    raw.countyTimeZones.push({ countyFips: "42101", zones: ["America/New_York"], citations: [citation] });
    const pack = statePackSchema.parse(raw);
    pack.rules[0].effectiveAt = { eventKey: "events.contractEffective" };
    const keys = relevantIntakeKeys([pack], { "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42101", "census") });
    expect(keys.has("home.timeZone")).toBe(false);
  });
});
