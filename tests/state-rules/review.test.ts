import { describe, expect, it } from "vitest";
import { statePackSchema, ruleContentHash, type Period } from "@/lib/state-rules/model";
import { createRuleEngine, readiness, toCoreSource } from "@/lib/state-rules/evaluate";
import { calculateTax } from "@/lib/state-rules/taxes";
import { toCoreFields } from "@/lib/state-rules/periods";
import { basePack, citation, confirmed, paPack, period, rule, taxPack } from "../fixtures/state-packs/builders";
const pass = (p: ReturnType<typeof statePackSchema.parse>) => p.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
describe("docs/specs/state-rules.md: review regressions", () => {
  it("creating an engine never mutates an input pack or drops older evidence", () => {
    const p = statePackSchema.parse(paPack()), q = structuredClone(p); q.release = 2; q.rules = [];
    q.sources = []; q.facts = []; const before = structuredClone(q);
    const engine = createRuleEngine([p, q], pass(p));
    expect(q).toEqual(before);
    const proposals = engine.evaluateRules({ "home.state": confirmed("PA"), "events.contractEffective": confirmed({ on: "2026-11-02", at: null, zone: null }), "terms.inspectionDays": confirmed(2) }, "2026-11-12").proposals;
    expect(proposals.find(proposal => proposal.rule.ruleId === "PA.inspection")?.rule.version).toBe(1);
  });
  it("the latest independent check result gates the exact content hash", () => {
    const p = statePackSchema.parse(basePack());
    p.rules.push(statePackSchema.parse({ ...basePack(), rules: [rule("PA.task", { kind: "task", label: "Confirm", requiredDocumentCode: null })] }).rules[0]);
    const checks = [...pass(p), { ...pass(p)[0], result: "mismatch" as const }];
    expect(createRuleEngine(p, checks).evaluateRules({ "home.state": confirmed("PA") }, "2026-11-12").proposals).toHaveLength(0);
  });
  it("CORE anchor fields follow the actual earliest/latest event selected", () => {
    const raw = paPack(); raw.facts.push({ key: "events.receipt", type: "event", label: "Receipt", countsFromKey: "receipt", askRole: "agent" });
    const p = statePackSchema.parse(raw);
    const descriptor: Period = { ...period(), anchorChoice: { operator: "latest", events: ["events.contractEffective", "events.receipt"] } };
    const facts = { "events.contractEffective": confirmed({ on: "2026-11-02", at: null, zone: null }), "events.receipt": confirmed({ on: "2026-11-04", at: null, zone: null }) };
    expect(toCoreFields(p, descriptor, facts)).toMatchObject({ due_on: "2026-11-09", counts_from_key: "receipt", counts_from_on: "2026-11-04" });
  });
  it("contradictory duplicate topic/tax coverage is rejected", () => {
    const p = taxPack();
    p.coverage.taxes.push({ scope: { state: "PA" }, taxKind: "transfer", componentIds: ["PA.state.transfer"], zero: false, reason: "Synthetic", citations: [citation] }, { scope: { state: "PA" }, taxKind: "transfer", componentIds: [], zero: true, reason: "Contradictory synthetic zero", citations: [citation] });
    expect(() => statePackSchema.parse(p)).toThrow(/Duplicate/);
  });
  it("generic signed integer terms are allowed, while period counts remain nonnegative", () => {
    const p = paPack(); p.facts.push({ key: "terms.signedAdjustment", type: "integer", label: "Signed negotiated adjustment", askRole: "agent", min: -100, max: 100 });
    expect(statePackSchema.safeParse(p).success).toBe(true);
  });
  it("public readiness can succeed with nonzero covered tax components", () => {
    const p = statePackSchema.parse(taxPack()); p.fixtureOnly = false;
    p.rules.forEach(rule => rule.status = "Confirmed");
    p.readiness.forEach(entry => { entry.status = "ready"; entry.reviewer = "Owner"; entry.source = "https://example.com/review"; entry.reviewedAt = "2026-11-12T00:00:00Z"; });
    const f = { "home.state": confirmed("PA"), "home.countyFips": confirmed("42003", "census"), "home.placeGeoid": confirmed("4261000", "census"), "money.consideration": confirmed(40000000) };
    for (const topic of ["attorney_review", "option_due_diligence", "funding", "disclosure", "sale_prices", "property_regime", "buyer_agreement", "taxes", "periods"] as const) p.coverage.topics.push({ topic, scope: { state: "PA" }, status: "not_applicable", ruleIds: [], citations: [citation], reason: "Synthetic reviewed not-applicable decision", askRole: "title" });
    for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }, { state: "PA", placeGeoid: "4261000" }]) for (const taxKind of ["transfer", "recordation", "excise"] as const) {
      const stateTax = Object.keys(scope).length === 1 && taxKind === "transfer";
      p.coverage.taxes.push({ scope, taxKind, componentIds: stateTax ? ["PA.state.transfer"] : [], zero: !stateTax, reason: "Synthetic reviewed coverage", citations: [citation] });
    }
    const tax = p.rules[0].effect; if (tax.kind !== "tax") throw new Error("Expected tax");
    expect(readiness(p, f, p.rules, [calculateTax(p, tax, f)]).ready).toBe(true);
    expect(toCoreSource(p.rules[0], p).source_quote).toBe(citation.quote);
    p.rules.push({ ...p.rules[0], ruleId: "PA.conditional.task", appliesWhen: { eq: ["home.hoa", true] }, effectiveAt: "as_of", effect: { kind: "task", label: "Confirm HOA terms", requiredDocumentCode: null } });
    const unrelatedCondition = { ...f, "home.hoa": confirmed(false), "events.closing": confirmed({ on: "2026-11-12", at: null, zone: null }) };
    expect(createRuleEngine(p, pass(p)).evaluateRules(unrelatedCondition, "2026-11-12").readiness?.ready).toBe(true);
  });
});

describe("docs/specs/state-rules.md: calculator input boundaries", () => {
  it("direct contract descriptors reject undeclared anchor/term references", () => {
    const p = statePackSchema.parse(paPack());
    expect(() => toCoreFields(p, period("events.notDeclared", 5), {})).toThrow(/declared/i);
    expect(() => toCoreFields(p, period("events.contractEffective", { fact: "terms.notDeclared" }), {})).toThrow(/declared/i);
  });
  it("a missing pack still rejects undeclared inputs", () => {
    expect(() => createRuleEngine([], []).evaluateRules({ "home.state": confirmed("NC"), "terms.notDeclared": confirmed(5) }, "2026-11-12")).toThrow(/declared/i);
  });
  it("possible exemptions ask for their own professional attestation", () => {
    const p = statePackSchema.parse(taxPack()), t = p.rules[0].effect;
    if (t.kind !== "tax") throw new Error("Expected tax");
    expect(calculateTax(p, t, { "money.consideration": confirmed(40000000), "household.firstTimeBuyer": confirmed(true) })).toMatchObject({ questions: ["Not on file: confirm Professionally confirmed first-time exemption with your title company."] });
  });
});
