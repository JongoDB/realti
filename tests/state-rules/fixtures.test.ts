import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { assertImportablePack, ruleContentHash, statePackSchema, type Facts, type StatePack } from "@/lib/state-rules/model";
import { evaluateCondition } from "@/lib/state-rules/conditions";
import { calculatePeriod, propertyZone } from "@/lib/state-rules/periods";
import { calculateTax } from "@/lib/state-rules/taxes";
import { createRuleEngine, toCoreSource } from "@/lib/state-rules/evaluate";
import { confirmed } from "../fixtures/state-packs/builders";
function load(state: string): StatePack { return statePackSchema.parse(JSON.parse(readFileSync(new URL(`../fixtures/state-packs/${state}/1.json`, import.meta.url), "utf8"))); }
function periodRule(pack: StatePack, id: string) { const rule = pack.rules.find(rule => rule.ruleId === id)!; if (rule.effect.kind !== "period") throw new Error("Expected period"); return rule.effect; }
const event = (on: string) => confirmed({ on, at: null, zone: null });
describe("docs/specs/state-rules.md: fixture-only reviewed shapes", () => {
  it.each(["TX", "CA", "MD", "PA", "AL", "MS"])("%s fixture validates and cannot be imported", state => {
    const p = load(state);
    expect(p.fixtureOnly).toBe(true); expect(p.readiness.every(entry => entry.status === "pending")).toBe(true);
    expect(() => assertImportablePack(p)).toThrow();
  });
  it("TX notice cutoff and §5A fee holiday selection remain distinct; county zones are data", () => {
    const p = load("TX");
    const f = { "events.contractEffective": event("2026-11-08"), "terms.optionDays": confirmed(3), "home.countyFips": confirmed("48113", "census") };
    expect(calculatePeriod(p, periodRule(p, "TX.option.review"), f)).toMatchObject({ on: "2026-11-11", at: "2026-11-11T23:00:00.000Z" });
    expect(calculatePeriod(p, periodRule(p, "TX.option.fee-delivery"), f)).toMatchObject({ on: "2026-11-12", at: null });
    expect(propertyZone(p, { "home.countyFips": confirmed("48229", "census") })).toBeNull();
    expect(p.calendars[0].citations.some(citation => citation.quote.includes("662.003(a)"))).toBe(true);
  });
  it("TX agreement gates stage and relationship; CA has no transaction-key registry", () => {
    const tx = load("TX"), agreement = tx.rules.find(rule => rule.ruleId === "TX.buyer-agreement.review")!;
    for (const relationship of ["represented", "showing_only", "none"]) expect(evaluateCondition(tx, agreement.appliesWhen, { "home.state": confirmed("TX"), "terms.stage": confirmed("pre_offer"), "terms.agentRelationship": confirmed(relationship) }).value).toBe(relationship !== "none");
    const ca = load("CA"); expect(ca.facts).toEqual([]);
    expect(propertyZone(ca, { "home.countyFips": confirmed("06037", "census") })).toBe("America/Los_Angeles");
    expect(ca.rules.find(rule => rule.ruleId === "CA.funding.confirm")?.authorityKind).toBe("custom");
    const source = toCoreSource(tx.rules[0], tx);
    expect(source).toMatchObject({ source_kind: "state_rule", source_rule_key: "TX.option.review", source_rule_version: "1" });
    expect(source.source_quote).toContain("5:00 p.m.");
    expect(typeof source.source_locator).toBe("string");
  });
  it("MD actual public evidence supports five-day receipt review and seller liability", () => {
    const p = load("MD"), r = p.rules[0];
    expect(p.rules[1].citations[0].quote).toMatch(/within 5 days following receipt/);
    expect(r.citations[0].quote).toMatch(/entirely by the seller/);
    if (r.effect.kind !== "tax") throw new Error("Expected tax");
    expect(calculateTax(p, r.effect, { "money.consideration": confirmed(40_000_000), "terms.improvedResidential": confirmed(true), "household.primaryResidence": confirmed(true), "taxAttestations.mdFirstTimeBuyer": confirmed("eligible", "professional_confirmed") })).toMatchObject({ amountCents: 100_000, buyerCents: 0, sellerCents: 100_000 });
  });
  it("PA adds named periods, attorney business review, condo receipts, annual filing and separate funding events", () => {
    const p = load("PA");
    expect(calculatePeriod(p, periodRule(p, "PA.attorney.review"), { "events.contractDelivered": event("2026-11-06"), "terms.attorneyReviewDays": confirmed(3) }).on).toBe("2026-11-12");
    const condo = p.rules.find(rule => rule.ruleId === "PA.condo.review")!;
    expect(evaluateCondition(p, condo.appliesWhen, {}).value).toBe("unknown");
    expect(evaluateCondition(p, condo.appliesWhen, { "home.condo": confirmed(false) }).value).toBe(false);
    expect(calculatePeriod(p, periodRule(p, "PA.annual.filing"), { "events.closing": event("2026-11-06") }).on).toBe("2027-04-15");
    expect(p.rules.find(rule => rule.ruleId === "PA.funding.confirm")?.effect).toMatchObject({ kind: "task" });
    expect(p.rules.find(rule => rule.ruleId === "PA.seller.fee")?.effect).toMatchObject({ recipient: "seller" });
    expect(p.rules.filter(rule => rule.effect.kind === "fact" && rule.effect.key === "disclosure_regime")).toHaveLength(3);
  });
  it.each(["AL", "MS"])("synthetic %s agreement conditions are generic pack data", state => {
    const p = load(state);
    expect(evaluateCondition(p, p.rules[0].appliesWhen, { "home.state": confirmed(state), "terms.stage": confirmed("pre_offer"), "terms.agentRelationship": confirmed("showing_only") }).value).toBe(true);
  });
  it("engine and calculators run entirely offline", () => {
    const fetch = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", fetch);
    try {
      for (const state of ["TX", "CA", "MD", "PA"]) {
        const p = load(state), checks = p.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
        const f: Facts = { "home.state": confirmed(state) };
        expect(createRuleEngine(p, checks).evaluateRules(f, "2026-11-12").notice).toContain("Not legal advice");
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it("PA disclosure regime alternatives are mutually exclusive", () => {
    const p = load("PA");
    const alternatives = p.rules.filter(rule => rule.effect.kind === "fact" && rule.effect.key === "disclosure_regime");
    expect(alternatives.filter(rule => evaluateCondition(p, rule.appliesWhen, {}).value === true)).toHaveLength(0);
    for (const value of ["disclosure", "disclaimer", "caveat_emptor"]) {
      const f = { "home.state": confirmed("PA"), "terms.disclosureRegime": confirmed(value, "professional_confirmed") };
      const regimeRules = p.rules.filter(rule => rule.effect.kind === "fact" && rule.effect.key === "disclosure_regime");
      const matched = regimeRules.filter(rule => evaluateCondition(p, rule.appliesWhen, f).value === true);
      expect(matched).toHaveLength(1); expect(matched[0].effect).toMatchObject({ value });
    }
  });

  it("MD rates are statutory evidence while the ordinary allocation is separately synthetic", () => {
    const p = load("MD"), r = p.rules[0];
    expect(r.authorityKind).toBe("law");
    const statute = r.citations.find(citation => citation.sourceId === "md-tax")!;
    expect(statute.quote).toContain("0.5%"); expect(statute.quote).toContain("0.25%");
    const assumption = r.citations.find(citation => p.sources.find(source => source.sourceId === citation.sourceId)?.synthetic);
    expect(assumption?.quote).toContain("50/50");
    expect(p.rules[1].authorityKind).toBe("law");
  });

});
