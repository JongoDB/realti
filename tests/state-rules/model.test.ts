import { describe, expect, it } from "vitest";
import { assertImportablePack, canonicalJson, conditionSchema, hashText, nationalFacts, ruleContentHash, statePackSchema, validateFacts } from "@/lib/state-rules/model";
import { evaluateCondition, evaluateScope, missingQuestion } from "@/lib/state-rules/conditions";
import { basePack, confirmed, paPack } from "../fixtures/state-packs/builders";

describe("docs/specs/state-rules.md: schema, facts and three-valued conditions", () => {
  const pack = () => statePackSchema.parse(paPack());
  it("rejects undeclared and type-invalid transaction facts, preserving known false and zero", () => {
    const p = pack();
    expect(() => validateFacts(p, { "terms.unknown": confirmed(7) })).toThrow("Undeclared");
    for (const value of ["7", -1, 3661, 1.5]) expect(() => validateFacts(p, { "terms.inspectionDays": confirmed(value) })).toThrow();
    expect(evaluateCondition(p, { eq: ["terms.inspectionDays", 0] }, { "terms.inspectionDays": confirmed(0) }).value).toBe(true);
    expect(evaluateCondition(p, { eq: ["home.hoa", false] }, { "home.hoa": confirmed(false) }).value).toBe(true);
  });
  it("validates declaration namespace, constraints and duplicate meanings", () => {
    const p = paPack();
    p.facts.push({ ...p.facts[1], max: 10 });
    expect(() => statePackSchema.parse(p)).toThrow("Conflicting declaration");
    const q = paPack(); q.facts[1].key = "money.inspectionDays";
    expect(() => statePackSchema.parse(q)).toThrow();
  });
  it("rejects undeclared condition references and invalid literals", () => {
    for (const condition of [{ eq: ["terms.missing", true] }, { eq: ["terms.inspectionDays", "7"] }, { gte: ["home.hoa", 1] }, { after: ["terms.inspectionDays", "events.contractEffective"] }]) {
      const p = paPack(); p.rules[0].appliesWhen = condition as unknown as typeof p.rules[0]["appliesWhen"];
      expect(() => statePackSchema.parse(p)).toThrow();
    }
  });
  it("bounds the AST and rejects unknown operators/extra fields/empty any", () => {
    for (const condition of [{ any: [] }, { sql: "true" }, { all: [], extra: true }, { all: Array.from({ length: 100 }, () => ({ all: [] })) }]) expect(conditionSchema.safeParse(condition).success).toBe(false);
    let nested: unknown = { all: [] };
    for (let i = 0; i < 10; i++) nested = { not: nested };
    expect(conditionSchema.safeParse(nested).success).toBe(false);
    expect(conditionSchema.safeParse({ all: [] }).success).toBe(true);
  });
  it("implements all/any/not unknown with decisive true/false and declared questions", () => {
    const p = pack();
    const unknown = { eq: ["terms.inspectionDays", 5] } as const;
    const u = { eq: [...unknown.eq] as [string, number] };
    expect(evaluateCondition(p, { all: [] }, {}).value).toBe(true);
    expect(evaluateCondition(p, { not: u }, {}).value).toBe("unknown");
    expect(evaluateCondition(p, { any: [u, { eq: ["home.hoa", true] }] }, { "home.hoa": confirmed(false) })).toMatchObject({ value: "unknown", missing: ["terms.inspectionDays"] });
    expect(evaluateCondition(p, { all: [u, { eq: ["home.hoa", true] }] }, { "home.hoa": confirmed(false) })).toMatchObject({ value: false, missing: [] });
    expect(evaluateCondition(p, { any: [u, { eq: ["home.hoa", true] }] }, { "home.hoa": confirmed(true) })).toMatchObject({ value: true, missing: [] });
    expect(evaluateCondition(p, u, {}).questions).toEqual(["Not on file: confirm inspection days with your agent."]);
  });
  it("scope excludes unrelated states before asking and respects exact geographic keys", () => {
    expect(evaluateScope({ state: "MD", countyFips: "24031" }, { "home.state": confirmed("TX") })).toEqual({ value: false, missing: [] });
    expect(evaluateScope({ state: "PA", placeGeoid: "4260000" }, { "home.state": confirmed("PA"), "home.countySubdivisionGeoid": confirmed("4200300001") }).value).toBe("unknown");
    const p = paPack(); p.rules[0].scope = { state: "TX", countyFips: "42003" } as typeof p.rules[0]["scope"];
    expect(() => statePackSchema.parse(p)).toThrow();
  });
  it("canonical hashes preserve arrays, sort keys and exclude runtime projections", () => {
    expect(canonicalJson({ b: 1, a: [2, 1] })).toBe('{"a":[2,1],"b":1}');
    expect(hashText("e\u0301\r\n")).toBe(hashText("é\n"));
    const r = pack().rules[0];
    expect(ruleContentHash({ ...r, status: "retired", lastVerifiedAt: "2026-11-12T00:00:00Z" })).toBe(ruleContentHash(r));
    expect(ruleContentHash({ ...r, statement: "Changed content" })).not.toBe(ruleContentHash(r));
  });
  it("validates evidence hashes, exact quotes and verified pages", () => {
    for (const modify of [(p: ReturnType<typeof paPack>) => { p.sources[0].snapshots[0].text += "changed"; }, (p: ReturnType<typeof paPack>) => { p.rules[0].citations[0] = { ...p.rules[0].citations[0], quote: "invented" }; }, (p: ReturnType<typeof paPack>) => { p.rules[0].citations[0].locator = { section: "fixture", page: 2 as unknown as null }; }]) {
      const p = paPack(); modify(p); expect(() => statePackSchema.parse(p)).toThrow();
    }
  });
  it("fixtures cannot become real packs or contribute to readiness", () => {
    expect(() => assertImportablePack(pack())).toThrow("Fixture-only");
    const p = paPack(); p.fixtureOnly = false;
    expect(() => statePackSchema.parse(p)).toThrow("Synthetic evidence");
    const q = basePack(); q.readiness[0].status = "ready";
    expect(() => statePackSchema.parse(q)).toThrow();
    q.readiness.pop(); expect(() => statePackSchema.parse(q)).toThrow();
  });
  it("USPS state validation rejects object prototype names", () => {
    for (const state of ["constructor", "toString", "ZZ"]) expect(statePackSchema.safeParse(basePack(state)).success).toBe(false);
  });

  it("national missing-fact questions have plain labels and appropriate professional roles", () => {
    const p = pack();
    expect(missingQuestion(p, "home.timeZone")).toBe("Not on file: confirm property time zone with your title company.");
    expect(missingQuestion(p, "household.financing")).toBe("Not on file: confirm financing type with your lender.");
    expect(missingQuestion(p, "home.well")).toBe("Not on file: confirm private well with your inspector.");
    expect(missingQuestion(p, "household.marriedOrDomesticPartner")).toBe("Not on file: confirm marriage or domestic partnership with your attorney.");
    for (const [key, definition] of Object.entries(nationalFacts)) {
      expect(definition.label).not.toBe(key.split(".")[1]);
      expect(missingQuestion(p, key)).not.toMatch(/with your title\./);
    }
  });

});
