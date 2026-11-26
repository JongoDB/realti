import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema, type Facts } from "../../lib/state-rules/model";
import { calculateTax } from "../../lib/state-rules/taxes";

const now = new Date("2026-11-26T12:00:00Z");
const load = () => statePackSchema.parse(JSON.parse(readFileSync(new URL("../../data/state-packs/PA/1.json", import.meta.url), "utf8")));
const facts = (extra: Record<string, unknown> = {}): Facts => Object.fromEntries(Object.entries({
  "home.state": "PA", "home.countyFips": "42003", "terms.stage": "closing",
  "money.stateTransferTaxable": 40_000_000,
  "events.closingPlanned": { on: "2026-12-15", at: null, zone: null }, ...extra,
}).map(([key, value]) => [key, { value, provenance: "household_confirmed", asOf: now.toISOString() }]));

describe("docs/specs/state-pa.md — rate-only state component, not complete cash to close", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
  afterEach(() => vi.useRealTimers());

  it("keeps the 1% state line separate from missing local costs and joint liability", () => {
    const pack = load(), rule = pack.rules.find(rule => rule.ruleId === "PA.tax.transfer")!;
    if (rule.effect.kind !== "tax") throw new Error("Expected state tax component");
    expect(rule).toMatchObject({ effectiveFrom: "2014-01-01", effectiveAt: { eventKey: "events.closingPlanned" } });
    expect(rule.effect).toMatchObject({ componentId: "PA.state.transfer", formula: { kind: "rate", numerator: 1, denominator: 100 }, liability: null, exemptions: [], negotiatedBuyerBpsFact: "terms.stateTransferBuyerBps" });
    const line = calculateTax(pack, rule.effect, facts());
    expect(line).toMatchObject({ amountCents: 400_000, buyerCents: 200_000, sellerCents: 200_000, allocationBasis: "customary", statutoryLiability: null, appliedExemption: null });
    const checks = pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" as const }));
    const result = createRuleEngine(pack, checks).evaluateRules(facts(), "2026-11-26");
    expect(result.taxes).toMatchObject({ totalCents: 400_000, label: "Known costs subtotal" });
    expect(result.taxes!.gaps.length).toBeGreaterThan(0);
    for (const id of ["PA.tax.transfer", "PA.tax.liability"]) expect(pack.rules.find(row => row.ruleId === id)?.reason).toContain("Buyer and seller may each be liable for the full tax. The split estimates their allocation; it does not limit the collector's rights.");
  });

  it("uses only the state allocation key and does not infer a first-time-buyer waiver", () => {
    const pack = load(), rule = pack.rules.find(row => row.ruleId === "PA.tax.transfer")!;
    if (rule.effect.kind !== "tax") throw new Error("Expected state tax component");
    const input = facts({ "terms.stateTransferBuyerBps": 2500, "terms.municipalTransferBuyerBps": 9000, "terms.schoolTransferBuyerBps": 0, "household.firstTimeBuyer": true });
    expect(calculateTax(pack, rule.effect, input)).toMatchObject({ amountCents: 400_000, buyerCents: 100_000, sellerCents: 300_000, allocationBasis: "negotiated", possible: [], appliedExemption: null });
    expect(pack.facts.some(row => row.key.startsWith("taxAttestations."))).toBe(false);
    expect(pack.coverage.taxes).toHaveLength(1);
    expect(pack.coverage.taxes[0]).toMatchObject({ scope: { state: "PA" }, taxKind: "transfer", zero: false, componentIds: ["PA.state.transfer"] });
  });

  it("does not price missing taxable bases, infer settlement from actual closing, or backdate current wording", () => {
    const pack = load(), checks = pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" as const }));
    const engine = createRuleEngine(pack, checks);
    const missingBase = facts(); delete missingBase["money.stateTransferTaxable"];
    const unpriced = engine.evaluateRules(missingBase, "2026-11-26");
    expect(unpriced.proposals.find(row => row.rule.ruleId === "PA.tax.transfer")?.calculation).toMatchObject({ amountCents: null, ordinaryCents: null });
    expect(unpriced.taxes).toMatchObject({ label: "Known costs subtotal" });
    expect(unpriced.taxes!.gaps.length).toBeGreaterThan(0);
    const missingPlanned = facts({ "events.closing": { on: "2026-12-15", at: null, zone: null } }); delete missingPlanned["events.closingPlanned"];
    const result = engine.evaluateRules(missingPlanned, "2026-11-26");
    expect(result.unknown).toContainEqual(expect.objectContaining({ ruleId: "PA.tax.transfer", missing: expect.arrayContaining(["events.closingPlanned"]) }));
    expect(result.proposals.some(row => row.rule.ruleId === "PA.tax.transfer")).toBe(false);
    expect(engine.evaluateRules(facts({ "events.closingPlanned": { on: "2013-12-31", at: null, zone: null } }), "2026-11-26").proposals.some(row => row.rule.ruleId === "PA.tax.transfer")).toBe(false);
  });
});
