import { describe, expect, it } from "vitest";
import { proposePlan, type GenerationInput } from "@/lib/plans/proposals";
import { emptyIntake } from "@/lib/plans/model";
import { addressKey, emptyFacts, newLookup } from "@/lib/jurisdictions/model";
import type { homes } from "@/lib/db/schema";
import { ruleContentHash, statePackSchema, topics } from "@/lib/state-rules/model";
import { createRuleEngine } from "@/lib/state-rules/evaluate";
import { toRulesFacts } from "@/lib/state-rules/intake-adapter";
import { confirmed } from "../fixtures/state-packs/builders";
import { reviewPack } from "./changes-fixtures";
import { calculateDateProposal, dateReviewHash } from "@/lib/plans/date-proposals";

function input(): GenerationInput {
  const now = new Date("2026-11-12T12:00:00Z");
  const home = { ...emptyFacts, id: "00000000-0000-4000-8000-000000000001", addressLine: "1 Main St", state: "PA", jurisdictionState: "PA", countyFips: "42101", jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() } } as typeof homes.$inferSelect;
  home.jurisdictionAddressKey = addressKey(home);
  const intake = emptyIntake(); intake.contextHomeId = home.id;
  intake.homes[home.id] = { [addressKey(home)]: { "events.contractEffective": { ...confirmed({ on: "2026-11-02", at: null, zone: null }), recordedByUserId: "recorder" } } };
  const pack = reviewPack();
  return { home, now, facts: { intake }, packs: [pack], checks: pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" })), privateUse: true };
}
const candidate = (value: GenerationInput) => proposePlan(value).candidates.find(row => row.semanticKey === "PA.plan.review")!;
describe("docs/specs/plan.md — date proposals and material review identity", () => {
  it("retains period calculation only on the origin proposal with stable material review metadata", () => {
    const value = input(), row = candidate(value);
    expect(row.dateProposal).toMatchObject({ on: "2026-11-07", ruleVersion: "1", inputHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(row.generatedFields.reviewHash).toBe(row.reviewHash);
    expect(row.generatedFields).not.toHaveProperty("dateProposal");
    const later = candidate({ ...value, now: new Date("2026-11-13T12:00:00Z") });
    expect(later.reviewHash).toBe(row.reviewHash);
    expect(later.dateProposal!.inputHash).toBe(row.dateProposal!.inputHash);
    expect(dateReviewHash(later.dateProposal)).toBe(dateReviewHash(row.dateProposal));
    value.facts.intake!.homes[value.home!.id][addressKey(value.home!)]["events.contractEffective"].value = { on: "2026-11-03", at: null, zone: null };
    expect(candidate(value)).toMatchObject({ reviewHash: row.reviewHash, dateProposal: { on: "2026-11-08" } });
    value.packs[0].rules[0].reason = "Materially changed explanation";
    value.checks[0].contentHash = ruleContentHash(value.packs[0].rules[0]);
    expect(candidate(value).reviewHash).not.toBe(row.reviewHash);
  });
  it("keeps unknown anchors and property zones unresolved in Plan", () => {
    const value = input();
    value.packs[0].countyTimeZones = [];
    expect(candidate(value).dateProposal).toMatchObject({ on: null });
    expect(proposePlan(value).candidates.some(row => row.originKind === "gap" && row.generatedFields.fullText.includes("time zone"))).toBe(true);
    delete value.facts.intake!.homes[value.home!.id][addressKey(value.home!)]["events.contractEffective"];
    expect(candidate(value).dateProposal).toMatchObject({ on: null });
  });
  it("compares actual date evidence and pin while ignoring only input recording timestamps", () => {
    const original = candidate(input()).dateProposal!;
    const repeated = structuredClone(original);
    repeated.convention.inputs["events.contractEffective"].asOf = "2026-11-13T12:00:00Z";
    expect(dateReviewHash(repeated)).toBe(dateReviewHash(original));
    expect(repeated.convention.inputs["events.contractEffective"].asOf).toBe("2026-11-13T12:00:00Z");
    const changedPin = { ...repeated, ruleVersion: "2" };
    expect(dateReviewHash(changedPin)).not.toBe(dateReviewHash(original));
    const changedCutoff = structuredClone(repeated);
    changedCutoff.convention.period.cutoff = "17:00:00";
    expect(dateReviewHash(changedCutoff)).not.toBe(dateReviewHash(original));
    const changedProvenance = structuredClone(repeated);
    changedProvenance.convention.inputs["events.contractEffective"].provenance = "professional_confirmed";
    expect(dateReviewHash(changedProvenance)).not.toBe(dateReviewHash(original));
    const changedInstant = structuredClone(repeated);
    changedInstant.convention.inputs["events.contractEffective"].value = { on: "2026-11-02", at: "2026-11-02T15:00:00Z", zone: "America/New_York" };
    expect(dateReviewHash(changedInstant)).not.toBe(dateReviewHash(original));
  });
  it("keeps the full guard stable for repeated evidence while rejecting changed values and provenance", () => {
    const value = input(), original = candidate(value).dateProposal!;
    const fact = value.facts.intake!.homes[value.home!.id][addressKey(value.home!)]["events.contractEffective"];
    fact.asOf = "2026-11-13T12:00:00Z";
    expect(candidate(value).dateProposal!.inputHash).toBe(original.inputHash);
    fact.value = { on: "2026-11-03", at: null, zone: null };
    expect(candidate(value).dateProposal!.inputHash).not.toBe(original.inputHash);
    fact.value = { on: "2026-11-02", at: null, zone: null };
    fact.provenance = "professional_confirmed";
    fact.professionalConfirmation = { role: "agent", confirmedOn: "2026-11-12" };
    expect(candidate(value).dateProposal!.inputHash).not.toBe(original.inputHash);
  });
  it("ignores unrelated pack noise in material identity but keeps eligibility checks real", () => {
    const value = input(), before = candidate(value);
    expect(before.reviewHash).toMatch(/^[a-f0-9]{64}$/);
    value.packs[0].readiness[0].reason = "Unrelated operator notes";
    expect(candidate(value).reviewHash).toBe(before.reviewHash);
    expect(proposePlan({ ...value, checks: [] }).candidates.some(row => row.originKind === "rule")).toBe(false);
  });
  it("excludes arithmetic anchors from material identity even when they also select the exact rule version", () => {
    const value = input();
    value.packs[0].rules[0].effectiveAt = { eventKey: "events.contractEffective" };
    value.checks[0].contentHash = ruleContentHash(value.packs[0].rules[0]);
    const before = candidate(value);
    value.facts.intake!.homes[value.home!.id][addressKey(value.home!)]["events.contractEffective"].value = { on: "2026-11-03", at: null, zone: null };
    expect(candidate(value).dateProposal!.on).toBe("2026-11-08");
    expect(candidate(value).reviewHash).toBe(before.reviewHash);
  });
  it("preserves the annual reference date while keeping the day-count triple null", () => {
    const value = input(), row = value.packs[0].rules[0];
    row.effect = { kind: "period", annual: { month: 4, day: 15 }, anchor: "events.contractEffective", firstOccurrence: "on_or_after", calendarId: null, calendarVersion: null, roll: "none", cutoff: null, zone: "property" };
    value.checks[0].contentHash = ruleContentHash(row);
    expect(calculateDateProposal(value, { ruleId: row.ruleId, version: 1 })).toMatchObject({ eligible: true, proposal: { on: "2027-04-15" }, coreFields: { period_days: null, day_basis: null, counts_from_key: null, counts_from_on: "2026-11-02" } });
  });
  it("does not authorize a private AI-drafted old pin after private use is disabled and its Confirmed successor makes the state ready", () => {
    const value = input(), pin = { ruleId: "PA.plan.review", version: 1 };
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: true, proposal: { on: "2026-11-07" } });
    value.home!.jurisdictionLookup = { ...value.home!.jurisdictionLookup!, placeStatus: "not_in_place" };
    const pack = value.packs[0], citations = pack.rules[0].citations;
    pack.rules.push({ ...pack.rules[0], version: 2, status: "Confirmed", lastVerifiedAt: "2026-11-12T12:00:00Z", reviewer: { userId: "fixture-reviewer", displayName: "Fixture reviewer", confirmedAt: "2026-11-12T12:00:00Z", basis: "Synthetic checked evidence" } });
    pack.coverage.topics = topics.map(topic => ({ topic, scope: { state: "PA" }, status: topic === "periods" ? "covered" : "not_applicable", ruleIds: topic === "periods" ? [pin.ruleId] : [], citations, reason: "Synthetic readiness control", askRole: "agent" }));
    pack.coverage.taxes = [{ state: "PA" }, { state: "PA", countyFips: "42101" }].flatMap(scope => (["transfer", "recordation", "excise"] as const).map(taxKind => ({ scope, taxKind, componentIds: [], zero: true, citations, reason: "Synthetic zero coverage control" })));
    pack.readiness = pack.readiness.map(entry => ({ ...entry, status: "ready", source: "https://example.com/readiness", reviewer: "Fixture reviewer", reviewedAt: "2026-11-12T12:00:00Z" }));
    value.packs = [statePackSchema.parse(pack)];
    value.checks = value.packs[0].rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" }));
    value.privateUse = false;
    const facts = toRulesFacts(value.facts, value.home, value.packs[0]);
    expect(createRuleEngine(value.packs, value.checks).evaluateRules(facts, "2026-11-12").readiness).toMatchObject({ ready: true });
    expect(calculateDateProposal(value, { ...pin, version: 2 })).toMatchObject({ eligible: true });
    expect(createRuleEngine(value.packs, value.checks).evaluatePinnedPeriod(pin, facts, "2026-11-12")).toMatchObject({ ok: true });
    expect(calculateDateProposal(value, pin)).toMatchObject({ eligible: false, code: "ineligible" });
  });
});
