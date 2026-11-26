import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { homes } from "../../lib/db/schema";
import { addressKey, emptyFacts, newLookup } from "../../lib/jurisdictions/model";
import { emptyIntake, type IntakeFact } from "../../lib/plans/model";
import { proposePlan, type GenerationInput } from "../../lib/plans/proposals";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { evaluateCondition, evaluateScope } from "../../lib/state-rules/conditions";
import { calculateDateProposal } from "../../lib/plans/date-proposals";
import { toRulesFacts } from "../../lib/state-rules/intake-adapter";
import { propertyZone, toCoreFields } from "../../lib/state-rules/periods";
import { ruleContentHash, statePackSchema, validateFacts, type Facts, type Rule, type StatePack } from "../../lib/state-rules/model";

const now = new Date("2026-11-26T12:00:00Z");
const contractIds = ["contract.review", "contract.inspection", "contract.inspection-response", "contract.mortgage-commitment", "contract.appraisal", "contract.deposit-delivery", "contract.title-order"].map(id => `PA.${id}`);
const confirmed = (value: IntakeFact["value"]): IntakeFact => ({ value, provenance: "household_confirmed", asOf: now.toISOString(), recordedByUserId: null });
async function candidate() {
  return statePackSchema.parse(JSON.parse(await readFile(new URL("../../data/state-packs/PA/1.json", import.meta.url), "utf8")));
}
function findRule(pack: StatePack, id: string): Rule {
  const found = pack.rules.find(rule => rule.ruleId === `PA.${id}`);
  expect(found, `PA.${id}`).toBeDefined(); return found!;
}
function facts(values: Record<string, IntakeFact["value"]>): Facts {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, provenance: key.startsWith("home.") ? "census" : "household_confirmed", asOf: now.toISOString() }]));
}
const annualFacts = (on: string, countyFips: string) => facts({ "home.state": "PA", "home.countyFips": countyFips,
  "household.primaryResidence": true, "terms.stage": "post_close", "events.closing": { on, at: null, zone: null } });
async function input(): Promise<GenerationInput> {
  const pack = await candidate();
  const home = { ...emptyFacts, id: "00000000-0000-4000-8000-000000000041", addressLine: "1 Synthetic Test Street", state: "PA", jurisdictionState: "PA", countyFips: "42003",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() } } as typeof homes.$inferSelect;
  home.jurisdictionAddressKey = addressKey(home);
  const intake = emptyIntake(); intake.contextHomeId = home.id;
  intake.household["household.financing"] = confirmed("conventional");
  const answers: Record<string, IntakeFact> = { "terms.stage": confirmed("under_contract") };
  for (const key of ["inspectionEnabled", "inspectionResponseEnabled", "mortgageCommitmentEnabled", "appraisalEnabled", "depositDeliveryRequired", "titleOrderRequired"]) answers[`terms.${key}`] = confirmed(true);
  // Supplying later reserved contract inputs cannot turn P1 review tasks into
  // a contract-date adapter or an automatically populated deadline.
  for (const [key, value] of [["inspectionDays", 11], ["inspectionResponseDays", 4], ["titleOrderDays", 9]] as const) answers[`terms.${key}`] = confirmed(value);
  answers["events.contractEffective"] = confirmed({ on: "2026-11-02", at: null, zone: null });
  intake.homes[home.id] = { [addressKey(home)]: answers };
  // Pure in-memory checking fixtures exercise applicability only. They never
  // create a check/status event, import, owner confirmation or live request.
  return { facts: { financing_type: "conventional", intake }, home, packs: [pack],
    checks: pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const })), privateUse: true, now };
}
async function postCloseInput(countyFips: string | null = "42003"): Promise<GenerationInput> {
  const value = await input(), intake = value.facts.intake!;
  value.home!.countyFips = countyFips;
  intake.household["household.primaryResidence"] = confirmed(true);
  const answers = intake.homes[value.home!.id][addressKey(value.home!)];
  answers["terms.stage"] = confirmed("post_close");
  answers["events.closing"] = confirmed({ on: "2026-11-26", at: null, zone: null });
  return value;
}

describe("docs/specs/state-pa.md — P1 contract, declared facts and annual reminders", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
  afterEach(() => vi.useRealTimers());

  it("P1 contract Steps remain undated", async () => {
    const value = await input(), pack = value.packs[0];
    const result = proposePlan(value);
    for (const id of contractIds) {
      expect(pack.rules.find(rule => rule.ruleId === id)?.effect.kind, id).toBe("task");
      const row = result.candidates.find(row => row.semanticKey === id);
      expect(row, id).toBeDefined();
      expect(row?.dateProposal, id).toBeNull();
      expect(row?.generatedFields.source).toMatchObject({ kind: "state_rule", ruleId: id, ruleVersion: "1" });
    }
    const mapped = toRulesFacts(value.facts, value.home, pack);
    const evaluated = createRuleEngine(pack, value.checks).evaluateRules(mapped, "2026-11-26");
    expect(evaluated.proposals.filter(row => contractIds.includes(row.rule.ruleId)).every(row => row.calculation === null)).toBe(true);
  });

  it("keeps escrow as review work and requires both parties' written permission in its exception explanation", async () => {
    const pack = await candidate(), rule = findRule(pack, "escrow.verify");
    expect(rule.effect.kind).toBe("task");
    const explanation = `${rule.statement} ${rule.reason}`;
    for (const phrase of [/business day/i, /written/i, /permission|consent/i, /both/i, /buyer|purchaser/i, /seller/i]) expect(explanation).toMatch(phrase);
    const context = facts({ "home.state": "PA", "terms.stage": "under_contract" });
    expect(evaluateCondition(pack, rule.appliesWhen, context)).toMatchObject({ value: "unknown", missing: expect.arrayContaining(["terms.brokerHoldsDeposit"]) });
    expect(evaluateCondition(pack, rule.appliesWhen, { ...context, ...facts({ "terms.brokerHoldsDeposit": false }) }).value).toBe(false);
    expect(evaluateCondition(pack, rule.appliesWhen, { ...context, ...facts({ "terms.brokerHoldsDeposit": true }) }).value).toBe(true);
  });

  it("keeps complete resale receipt and earlier conveyance as attorney-reviewed explanations, not a fabricated minimum-date formula", async () => {
    const pack = await candidate();
    for (const [id, event] of [["condo.resale", "condoPackageReceived"], ["planned-community.resale", "plannedCommunityPackageReceived"]]) {
      const rule = findRule(pack, id);
      expect(rule).toMatchObject({ askRole: "attorney", effect: { kind: "task" } });
      const explanation = `${rule.statement} ${rule.reason}`;
      for (const phrase of [/complete/i, /five|\b5\b/i, /conveyance/i, /earlier|whichever.*first/i]) expect(explanation).toMatch(phrase);
      expect(pack.facts.find(fact => fact.key === `events.${event}`)).toMatchObject({ type: "event", askRole: "attorney" });
    }
  });

  it.each([
    ["homestead.march", "42003", "2026-02-28", "2026-03-01"],
    ["homestead.march", "42003", "2026-03-01", "2026-03-01"],
    ["homestead.march", "42003", "2026-03-02", "2027-03-01"],
  ])("%s uses the first annual occurrence on or after actual closing %s/%s", async (id, county, closing, due) => {
    const pack = await candidate(), rule = findRule(pack, id);
    if (rule.effect.kind !== "period" || !("annual" in rule.effect)) throw new Error("Expected annual homestead descriptor");
    expect(rule.effect).toMatchObject({ annual: { month: 3, day: 1 }, anchor: "events.closing", firstOccurrence: "on_or_after", calendarId: null, calendarVersion: null, roll: "none", cutoff: null, zone: "property" });
    // Descriptor arithmetic is not authority: source effective dates and each
    // independent check still gate operative PLAN proposals.
    const core = toCoreFields(pack, rule.effect, annualFacts(closing, county));
    expect(core).toMatchObject({ due_on: due, period_days: null, day_basis: null, counts_from_key: null, counts_from_on: closing });
    expect(core.counting_convention).toMatchObject({ propertyZone: "America/New_York", computedUtc: null, period: { annual: rule.effect.annual } });
  });

  it("separates Philadelphia from March and treats a missing county as unknown", async () => {
    const pack = await candidate(), march = findRule(pack, "homestead.march"), philly = findRule(pack, "homestead.philadelphia");
    const eligible = (rule: Rule, value: Facts) => ({ scope: evaluateScope(rule.scope, value).value, condition: evaluateCondition(pack, rule.appliesWhen, value).value });
    const rest = annualFacts("2026-11-26", "42003"), city = annualFacts("2026-11-26", "42101");
    expect(eligible(march, rest)).toEqual({ scope: true, condition: true });
    expect(eligible(march, city).condition).toBe(false);
    expect(eligible(philly, city)).toEqual({ scope: true, condition: true });
    expect(eligible(philly, rest).scope).toBe(false);
    expect(philly.effect.kind).toBe("task");
    delete rest["home.countyFips"];
    expect(eligible(march, rest).condition).toBe("unknown");
    expect(eligible(philly, rest).scope).toBe("unknown");
  });

  it("keeps Philadelphia's unavailable official filing evidence as an undated Ask-City gap", async () => {
    const pack = await candidate(), rule = findRule(pack, "homestead.philadelphia");
    expect(rule).toMatchObject({ effectiveFrom: null, scope: { state: "PA", countyFips: "42101" }, effect: { kind: "task" } });
    expect(rule.effect).not.toHaveProperty("annual");
    expect(`${rule.statement} ${rule.reason} ${rule.effect.kind === "task" ? rule.effect.label : ""}`).toMatch(/ask the city of philadelphia/i);
    const value = annualFacts("2026-11-26", "42101");
    const checks = pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
    const proposal = createRuleEngine(pack, checks).evaluateRules(value, "2026-11-26").proposals.find(proposal => proposal.rule.ruleId === rule.ruleId);
    expect(proposal).toMatchObject({ explanatoryOnly: true, calculation: null });
  });

  it("uses cited county zones and never infers one from a state or array order", async () => {
    const pack = await candidate();
    for (const county of ["42003", "42101", "42091", "42045"]) {
      expect(pack.countyTimeZones.find(row => row.countyFips === county)).toMatchObject({ zones: ["America/New_York"], citations: expect.any(Array) });
      expect(propertyZone(pack, facts({ "home.state": "PA", "home.countyFips": county }))).toBe("America/New_York");
    }
    for (const row of pack.countyTimeZones) { expect(row.countyFips).toMatch(/^42\d{3}$/); expect(row.zones).toEqual(["America/New_York"]); expect(row.citations.length).toBeGreaterThan(0); }
    expect(propertyZone(pack, facts({ "home.state": "PA" }))).toBeNull();
  });

  it("March filing requires actual closing, not an estimated or planned closing", async () => {
    const value = await postCloseInput(), rule = findRule(value.packs[0], "homestead.march");
    const pin = { ruleId: rule.ruleId, version: rule.version };
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: true, proposal: { on: "2027-03-01" } });
    const answers = value.facts.intake!.homes[value.home!.id][addressKey(value.home!)];
    delete answers["events.closing"];
    answers["events.closingPlanned"] = confirmed({ on: "2026-11-26", at: null, zone: null });
    const unresolved = calculateDateProposal(value, pin);
    expect(unresolved.proposal?.on ?? null).toBeNull();
    expect(unresolved.missing).toContain("events.closing");
    if (unresolved.eligible) expect(unresolved.coreFields).toMatchObject({ due_on: null, counts_from_on: null });
  });

  it("the real March rule proposes a filing date after passing memory checks, with Philadelphia and missing county excluded", async () => {
    // No rule date, status, period or calendar is overwritten here. The only
    // synthetic authority is the ordinary in-memory passing-check fixture.
    const value = await postCloseInput(), rule = findRule(value.packs[0], "homestead.march");
    const pin = { ruleId: rule.ruleId, version: rule.version };
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: true, proposal: { on: "2027-03-01" },
      coreFields: { due_on: "2027-03-01", period_days: null, day_basis: null, counts_from_key: null } });
    expect(calculateDateProposal(await postCloseInput("42101"), pin)).toMatchObject({ eligible: false, proposal: null });
    expect(calculateDateProposal(await postCloseInput(null), pin)).toMatchObject({ eligible: false, proposal: null });
  });

  it("keeps PLAN's date proposal unresolved when the required county-zone evidence is missing", async () => {
    const value = await input(), pack = value.packs[0], rule = findRule(pack, "homestead.march");
    const intake = value.facts.intake!;
    intake.household["household.primaryResidence"] = confirmed(true);
    const answers = intake.homes[value.home!.id][addressKey(value.home!)];
    answers["terms.stage"] = confirmed("post_close"); answers["events.closing"] = confirmed({ on: "2026-11-26", at: null, zone: null });
    // Synthetic, memory-only eligibility isolates the existing zone guard. It
    // does not establish this date in the public evidence or import authority.
    rule.effectiveFrom = "2000-01-01";
    value.checks = pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" }));
    const pin = { ruleId: rule.ruleId, version: rule.version };
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: true, proposal: { on: "2027-03-01" } });
    pack.countyTimeZones = [];
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: true, proposal: { on: null }, missing: expect.arrayContaining(["home.timeZone"]) });
  });

  it("keeps missing and unsupported confirmation provenance unknown without turning false into missing", async () => {
    const value = await input(), pack = value.packs[0], answers = value.facts.intake!.homes[value.home!.id][addressKey(value.home!)];
    const rule = findRule(pack, "contract.inspection");
    answers["terms.inspectionEnabled"] = { ...confirmed(true), provenance: "professional_confirmed" };
    let mapped = toRulesFacts(value.facts, value.home, pack);
    expect(evaluateCondition(pack, rule.appliesWhen, mapped)).toMatchObject({ value: "unknown", missing: expect.arrayContaining(["terms.inspectionEnabled"]) });
    answers["terms.inspectionEnabled"] = confirmed(false);
    mapped = toRulesFacts(value.facts, value.home, pack);
    expect(mapped["terms.inspectionEnabled"]?.value).toBe(false);
    expect(evaluateCondition(pack, rule.appliesWhen, mapped).value).toBe(false);
    answers["terms.inspectionEnabled"] = { ...confirmed(true), provenance: "document_confirmed" };
    expect(toRulesFacts(value.facts, value.home, pack)).not.toHaveProperty("terms.inspectionEnabled");
  });

  it("does not reuse entered geography, listing HOA or old-address answers as confirmed transaction facts", async () => {
    const value = await input(), pack = value.packs[0];
    const legacy = toRulesFacts({ financing_type: "conventional", hoa_or_condo: true }, value.home, pack);
    for (const key of ["household.financing", "home.hoa", "home.condo", "terms.inspectionEnabled"]) expect(legacy).not.toHaveProperty(key);
    const changed = { ...value.home!, addressLine: "2 A Different Synthetic Street" };
    const stale = toRulesFacts(value.facts, changed, pack);
    expect(stale).not.toHaveProperty("home.state"); expect(stale).not.toHaveProperty("terms.inspectionEnabled");
  });

  it("validates reserved day counts without defaulting unknown contractual terms", async () => {
    const pack = await candidate();
    for (const key of ["inspectionDays", "inspectionResponseDays", "appraisalDays", "depositDeliveryDays", "titleOrderDays", "mortgageCommitmentDays"]) {
      expect(pack.facts.find(fact => fact.key === `terms.${key}`)).toMatchObject({ type: "integer", min: 0, max: 3660 });
      for (const count of [0, 3660]) expect(() => validateFacts(pack, facts({ [`terms.${key}`]: count }))).not.toThrow();
      for (const count of [-1, 3661, 1.5, "10"]) expect(() => validateFacts(pack, facts({ [`terms.${key}`]: count }))).toThrow();
      expect(() => validateFacts(pack, { [`terms.${key}`]: null })).not.toThrow();
    }
  });

  it("selects a future synthetic annual successor for new work while calculating the original March pin unchanged", async () => {
    const first = structuredClone(await candidate()); first.fixtureOnly = true;
    const original = findRule(first, "homestead.march");
    if (original.effect.kind !== "period" || !("annual" in original.effect)) throw new Error("Expected annual descriptor");
    // These dates and the April successor are synthetic engine fixtures, not
    // evidence, a legal change or a candidate for publishing/import.
    original.effectiveFrom = "2000-01-01";
    const oldHash = ruleContentHash(original), oldCitations = structuredClone(original.citations);
    const second = structuredClone(first); second.release = first.release + 1;
    const successor = findRule(second, "homestead.march");
    if (successor.effect.kind !== "period" || !("annual" in successor.effect)) throw new Error("Expected annual descriptor");
    successor.version = original.version + 1; successor.effectiveFrom = "2027-01-01";
    successor.statement = "Synthetic successor fixture only: April filing date.";
    successor.effect.annual = { month: 4, day: 1 };
    const checks = [first, second].flatMap(pack => pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const })));
    const engine = createRuleEngine([first, second], checks), value = annualFacts("2026-11-26", "42003");
    const selected = (asOf: string) => engine.evaluateRules(value, asOf).proposals.find(proposal => proposal.rule.ruleId === original.ruleId);
    expect(selected("2026-12-31")).toMatchObject({ rule: { version: original.version }, calculation: { on: "2027-03-01" } });
    expect(selected("2027-01-01")).toMatchObject({ rule: { version: successor.version }, calculation: { on: "2027-04-01" } });
    const pinned = engine.evaluatePinnedPeriod({ ruleId: original.ruleId, version: original.version }, value, "2027-01-01");
    expect(pinned).toMatchObject({ ok: true, rule: { version: original.version, citations: oldCitations }, calculation: { on: "2027-03-01" } });
    expect(engine.evaluatePinnedPeriod({ ruleId: successor.ruleId, version: successor.version }, value, "2026-12-31")).toMatchObject({ ok: false, code: "ineligible" });
    expect(ruleContentHash(original)).toBe(oldHash);
  });
});
