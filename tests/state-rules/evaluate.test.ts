import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { statePackSchema, ruleContentHash, type Facts, type Rule } from "@/lib/state-rules/model";
import { createRuleEngine, calculateFee, readiness } from "@/lib/state-rules/evaluate";
import { calculatePeriod } from "@/lib/state-rules/periods";
import { evaluateCondition } from "@/lib/state-rules/conditions";
import { basePack, confirmed, mdPack, paPack, rule, taxPack } from "../fixtures/state-packs/builders";
import { gapCompatibilityCases } from "./gap-compatibility-cases";
const event = (on: string, at: string | null = null) => confirmed({ on, at, zone: null });
const checked = (rules: Rule[]) => rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));

describe("docs/specs/state-rules.md and docs/specs/plan.md: structured gaps", () => {
  it("structured gaps preserve every prior text and carry askRole", () => {
    type RecordedOutcome = { gaps: number[]; conflicts: number[]; readiness: { ready: boolean; fixtureOnly: boolean; gaps: number[] } | null };
    const recorded: { provenance: { baseline: string }; strings: string[]; outcomes: RecordedOutcome[]; cases: [string, number][] } = JSON.parse(readFileSync(new URL("../fixtures/state-packs/gap-compatibility.json", import.meta.url), "utf8"));
    const cases = gapCompatibilityCases();
    expect(recorded.provenance.baseline).toBe("5e79726d50fb402205a1cf52a1156cb5205a406d");
    expect(cases.map(input => input.id)).toEqual(recorded.cases.map(([id]) => id));
    expect(recorded.outcomes.some(outcome => outcome.conflicts.length > 0)).toBe(true);
    const rolesSeen = new Set<string>();
    const texts = (ids: number[]) => ids.map(id => recorded.strings[id]);
    for (const [index, input] of cases.entries()) {
      const checks = input.checks === "unchecked" ? [] : checked(input.pack!.rules).map(check => ({ ...check, result: input.checks === "mismatch" ? "mismatch" as const : check.result }));
      const result = createRuleEngine(input.pack ?? [], checks).evaluateRules(input.facts, input.asOf);
      const expected = recorded.outcomes[recorded.cases[index][1]];
      expect({
        gaps: result.gaps.map(gap => gap.text), conflicts: result.conflicts.map(gap => gap.text),
        readiness: result.readiness ? { ready: result.readiness.ready, fixtureOnly: result.readiness.fixtureOnly, gaps: result.readiness.gaps.map(gap => gap.text) } : null,
      }, input.id).toEqual({
        gaps: texts(expected.gaps), conflicts: texts(expected.conflicts),
        readiness: expected.readiness ? { ...expected.readiness, gaps: texts(expected.readiness.gaps) } : null,
      });
      for (const gap of [...result.gaps, ...result.conflicts, ...(result.readiness?.gaps ?? [])]) {
        expect(["agent", "attorney", "title", "lender", "inspector", "insurance"], input.id).toContain(gap.askRole);
        const label = gap.askRole === "title" ? "title company" : gap.askRole;
        expect(gap.text, `${input.id}: ${gap.text}`).toMatch(new RegExp(`\\b(?:ask|with) your ${label}\\b`, "i"));
        rolesSeen.add(gap.askRole);
      }
      for (const conflict of result.conflicts) expect(result.gaps, input.id).toContain(conflict);
    }
    expect([...rolesSeen].sort()).toEqual(["agent", "attorney", "inspector", "insurance", "lender", "title"]);
  });
  it("missing-input and unchecked-rule gaps retain their rule and topic metadata", () => {
    const raw = basePack();
    raw.rules = [rule("PA.missing", { kind: "task", label: "Confirm financing", requiredDocumentCode: null }, {
      topic: "disclosure", askRole: "attorney", appliesWhen: { eq: ["household.financing", "cash"] },
    })];
    const pack = statePackSchema.parse(raw);
    const unknown = createRuleEngine(pack, []).evaluateRules({ "home.state": confirmed("PA") }, "2026-11-12");
    expect(unknown.gaps).toContainEqual({ text: "Not on file: confirm financing type with your lender.", ruleId: "PA.missing", topic: "disclosure", askRole: "lender" });
    const stale = createRuleEngine(pack, []).evaluateRules({ "home.state": confirmed("PA"), "household.financing": confirmed("cash") }, "2026-11-12");
    expect(stale.gaps).toContainEqual({ text: "Not on file: PA.missing selected version 1 is expired, stale, retired, or unchecked; ask your attorney.", ruleId: "PA.missing", topic: "disclosure", askRole: "attorney" });
  });
  it("calculator questions retain the professional they actually ask", () => {
    const pack = statePackSchema.parse(paPack());
    pack.rules = [{ ...pack.rules[0], askRole: "attorney" }];
    const result = createRuleEngine(pack, checked(pack.rules)).evaluateRules({ "home.state": confirmed("PA"), "events.contractEffective": event("9999-12-31"), "terms.inspectionDays": confirmed(5) }, "2026-11-12");
    expect(result.gaps).toContainEqual({ text: "Not on file: confirm a supported deadline date with your agent.", ruleId: "PA.inspection", topic: "periods", askRole: "agent" });
  });
});

describe("docs/specs/state-rules.md: MD late receipt", () => {
  const pack = statePackSchema.parse(mdPack()), r = pack.rules[1];
  const f = (): Facts => ({ "home.state": confirmed("MD"), "terms.disclosureStatuteApplies": confirmed(true, "professional_confirmed"), "terms.windowStillRelevant": confirmed(true, "professional_confirmed"), "events.contractEffective": event("2026-11-02"), "events.disclosureReceived": event("2026-11-04") });
  it("late receipt matches and proposes November 9 without inventing cutoff/effective date", () => {
    expect(evaluateCondition(pack, r.appliesWhen, f()).value).toBe(true);
    if (r.effect.kind !== "period") throw new Error("Expected period");
    expect(calculatePeriod(pack, r.effect, f())).toMatchObject({ on: "2026-11-09", at: null });
    const result = createRuleEngine(pack, checked(pack.rules)).evaluateRules(f(), "2026-11-12");
    expect(result.proposals).toHaveLength(0); expect(result.gaps.map(gap => gap.text).join(" ")).toMatch(/effective date/);
  });
  it.each(["events.contractEffective", "events.disclosureReceived"])("missing %s stays unknown", key => {
    const facts = f(); delete facts[key];
    expect(evaluateCondition(pack, r.appliesWhen, facts)).toMatchObject({ value: "unknown", missing: [key] });
  });
  it.each(["2026-11-02", "2026-11-01"])("equal/earlier receipt %s is false", on => {
    expect(evaluateCondition(pack, r.appliesWhen, { ...f(), "events.disclosureReceived": event(on) }).value).toBe(false);
  });
  it("before is strict; mixed precision is unknown, including opposite directions", () => {
    expect(evaluateCondition(pack, { before: ["events.contractEffective", "events.disclosureReceived"] }, f()).value).toBe(true);
    expect(evaluateCondition(pack, { before: ["events.contractEffective", "events.contractEffective"] }, f()).value).toBe(false);
    const mixed = { ...f(), "events.disclosureReceived": event("2026-11-04", "2026-11-04T12:00:00Z") };
    for (const condition of [{ before: ["events.contractEffective", "events.disclosureReceived"] }, { after: ["events.disclosureReceived", "events.contractEffective"] }]) expect(evaluateCondition(pack, condition as { before: [string, string] }, mixed).value).toBe("unknown");
    expect(evaluateCondition(pack, r.appliesWhen, { ...f(), "events.contractEffective": event("2026-11-02", "2026-11-02T12:00:00Z"), "events.disclosureReceived": event("2026-11-04", "2026-11-04T12:00:00Z") }).value).toBe(true);
  });
  it("unrelated states cause no missing receipt questions", () => {
    const result = createRuleEngine(pack, []).evaluateRules({ "home.state": confirmed("TX") }, "2026-11-12");
    expect(result.unknown).toHaveLength(0);
  });
});

describe("docs/specs/state-rules.md: identity and version selection", () => {
  function versions(kind: "task" | "fact" | "fee" = "task") {
    const p = paPack(); p.rules = [];
    const effect = kind === "task" ? { kind, label: "Confirm closing", requiredDocumentCode: null } : kind === "fact" ? { kind, key: "funding_practice", value: "wet" } : { kind, amount: { fixedCents: 100 }, recipient: "escrow", refundable: "unknown", creditedAtClosing: "unknown", paymentPeriodRuleId: null };
    p.rules.push(rule("PA.selection", effect, { effectiveAt: { eventKey: "events.contractEffective" }, effectiveFrom: "2026-01-01" }), rule("PA.selection", effect, { version: 2, effectiveAt: { eventKey: "events.contractEffective" }, effectiveFrom: "2026-07-01", effectiveTo: "2026-10-01" }));
    return statePackSchema.parse(p);
  }
  it.each(["task", "fact", "fee"] as const)("%s uses its explicit event date, never phase or asOf", kind => {
    const p = versions(kind), engine = createRuleEngine(p, checked(p.rules));
    const facts = (on: string) => ({ "home.state": confirmed("PA"), "events.contractEffective": event(on) });
    expect(engine.evaluateRules(facts("2026-06-30"), "2026-11-12").proposals[0].rule.version).toBe(1);
    expect(engine.evaluateRules(facts("2026-07-01"), "2026-01-01").proposals[0].rule.version).toBe(2);
    expect(engine.evaluateRules(facts("2026-10-01"), "2026-11-12").proposals).toHaveLength(0);
    expect(engine.evaluateRules(facts("2025-12-31"), "2026-11-12").proposals).toHaveLength(0);
    expect(engine.evaluateRules({ "home.state": confirmed("PA") }, "2026-11-12").unknown[0].missing).toContain("events.contractEffective");
  });
  it.each(["needs-re-check", "retired", "unchecked", "changed_hash"])("selected %s produces a gap without falling back", condition => {
    const p = versions();
    if (condition === "needs-re-check" || condition === "retired") p.rules[1].status = condition;
    const checks = condition === "unchecked" ? checked([p.rules[0]]) : checked(p.rules);
    if (condition === "changed_hash") checks[1].contentHash = "0".repeat(64);
    const engine = createRuleEngine(p, checks);
    const result = engine.evaluateRules({ "home.state": confirmed("PA"), "events.contractEffective": event("2026-08-01") }, "2026-11-12");
    expect(result.proposals).toHaveLength(0); expect(result.gaps.map(gap => gap.text).join(" ")).toMatch(/Not on file/);
  });
  it("same-version content conflicts and selector changes are rejected across packs", () => {
    const p = versions(), q = structuredClone(p); q.rules[0].statement = "Conflicting content";
    expect(() => createRuleEngine([p, q], [])).toThrow(/content/i);
    const r = structuredClone(p); r.rules = [{ ...r.rules[0], version: 3, effectiveAt: "as_of" }];
    expect(() => createRuleEngine([p, r], [])).toThrow(/effectiveAt/);
  });
  it("unknown-effective explanations are labeled; operative rates never publish", () => {
    const p = versions("fact"); p.rules = [{ ...p.rules[0], effectiveFrom: null, effectiveAt: "as_of" }];
    const result = createRuleEngine(p, checked(p.rules)).evaluateRules({ "home.state": confirmed("PA") }, "2026-11-12");
    expect(result.proposals[0]).toMatchObject({ explanatoryOnly: true, effectiveDateLabel: "Not on file" });
  });
});

describe("docs/specs/state-rules.md: fees, coverage and readiness", () => {
  it("fees retain recipient and credit treatment and missing money is unknown", () => {
    const p = statePackSchema.parse(taxPack());
    const fee = { kind: "fee" as const, amount: { fact: "money.consideration" }, recipient: "seller" as const, refundable: "conditional" as const, creditedAtClosing: "yes" as const, paymentPeriodRuleId: null };
    expect(calculateFee(p, fee, {})).toMatchObject({ amountCents: null });
    expect(calculateFee(p, fee, { "money.consideration": confirmed(50000) })).toMatchObject({ amountCents: 50000, recipient: "seller", creditedAtClosing: "yes" });
  });
  it("missing topics/state/local coverage produce explicit national Ask tasks", () => {
    const missing = createRuleEngine([], []).evaluateRules({ "home.state": confirmed("NC") }, "2026-11-12");
    expect(missing.gaps.map(gap => gap.text)).toContain("Local rule not on file: ask your title company.");
    expect(missing.gaps.some(gap => gap.text.includes("Not on file") && gap.askRole === "attorney")).toBe(true);
    const p = statePackSchema.parse(basePack());
    expect(createRuleEngine(p, []).evaluateRules({ "home.state": confirmed("PA") }, "2026-11-12").gaps.length).toBeGreaterThan(8);
  });
  it("fixture packs are always unready even if all entries appear ready", () => {
    const p = statePackSchema.parse(basePack());
    for (const entry of p.readiness) entry.status = "ready";
    expect(readiness(p, { "home.state": confirmed("PA") }, [])).toMatchObject({ ready: false });
  });
  it("invalid negotiated allocations through evaluateRules are line gaps, not whole-run errors", () => {
    const raw = taxPack();
    raw.rules.push(rule("PA.unrelated.task", { kind: "task", label: "Confirm the unrelated task", requiredDocumentCode: null }));
    const p = statePackSchema.parse(raw), engine = createRuleEngine(p, checked(p.rules));
    for (const allocation of [confirmed(10001), confirmed("2500"), confirmed(2500, "census")]) {
      const result = engine.evaluateRules({ "home.state": confirmed("PA"), "money.consideration": confirmed(40000000), "events.closing": event("2026-11-12"), "household.firstTimeBuyer": confirmed(false), "terms.stateBuyerBps": allocation }, "2026-11-12");
      expect(result.proposals.some(proposal => proposal.rule.ruleId === "PA.unrelated.task")).toBe(true);
      expect(result.taxes?.lines[0]).toMatchObject({ amountCents: 400000, buyerCents: null, sellerCents: null });
      expect(result.gaps.map(gap => gap.text).join(" ")).toContain("negotiated allocation");
    }
  });

});
