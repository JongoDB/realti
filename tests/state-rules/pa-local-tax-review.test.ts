import { describe, expect, it } from "vitest";
import { statePackSchema, type Citation, type Facts, type StatePack } from "@/lib/state-rules/model";
import { evaluateCondition, evaluateScope } from "@/lib/state-rules/conditions";
import { basePack, citation, confirmed, rule, tax } from "../fixtures/state-packs/builders";

// RLT-42 / state-pa.md: review-time invariants, never runtime tax policy.
// All evidence below is synthetic and fixtureOnly; it establishes no real taxing power.
type Rate = { numerator: number; denominator: number };
type Review = {
  schemaVersion: 1; state: "PA"; release: number;
  authorities: { ruleId: string; version: number; kind: "ltea" | "home_rule" | "special_statute" | "unknown"; citations: Citation[]; rateCeiling: Rate | null }[];
  agreements: { municipalityComponentId: string; schoolComponentIds: string[]; citations: Citation[] }[];
};
type Issue = { code: string; components: string[] };

const facts: Facts = {
  "home.state": confirmed("PA", "census"),
  "home.countyFips": confirmed("42003", "census"),
  "home.countySubdivisionGeoid": confirmed("4200361000", "census"),
  "home.schoolDistrictGeoid": confirmed("4219170", "census"),
};

function fixture(municipal: Rate = { numerator: 1, denominator: 200 }, school: Rate = { numerator: 1, denominator: 200 }) {
  const raw = basePack();
  raw.release = 2;
  raw.facts.push(
    { key: "money.localTransferTaxable", type: "money", label: "Synthetic transfer base", min: 0, max: Number.MAX_SAFE_INTEGER, askRole: "title" },
    { key: "events.closingPlanned", type: "event", label: "Planned closing", countsFromKey: "closing_planned", askRole: "title" },
  );
  for (const [name, scope, rate] of [
    ["municipal", { state: "PA", countyFips: "42003", countySubdivisionGeoid: "4200361000" }, municipal],
    ["school", { state: "PA", schoolDistrictGeoid: "4219170" }, school],
  ] as const) {
    raw.rules.push(rule(`PA.fixture.${name}`, tax(`PA.fixture.${name}`, {
      scope, formula: { kind: "rate", ...rate }, basis: { fact: "money.localTransferTaxable" }, effectiveDateEvent: "events.closingPlanned",
    }), { scope, topic: "taxes", effectiveAt: { eventKey: "events.closingPlanned" } }));
  }
  const pack = statePackSchema.parse(raw);
  const review: Review = {
    schemaVersion: 1, state: "PA", release: 2,
    authorities: pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, kind: "ltea", citations: [structuredClone(citation)], rateCeiling: null })),
    agreements: [],
  };
  return { pack, review };
}

function reviewLocalRates(pack: StatePack, review: Review, input: Facts): Issue[] {
  statePackSchema.parse(pack);
  const issues: Issue[] = [];
  const issue = (code: string, components: string[]) => issues.push({ code, components });
  const validRate = (rate: Rate): boolean => Number.isSafeInteger(rate.numerator) && rate.numerator >= 0 && Number.isSafeInteger(rate.denominator) && rate.denominator > 0;
  const compare = (a: Rate, b: Rate) => BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator);
  const sum = (rates: Rate[]) => rates.reduce((a, b) => ({ n: a.n * BigInt(b.denominator) + BigInt(b.numerator) * a.d, d: a.d * BigInt(b.denominator) }), { n: 0n, d: 1n });
  const cited = (citations: Citation[]) => citations.length > 0 && citations.every(item => {
    const source = pack.sources.find(source => source.sourceId === item.sourceId);
    const snapshot = source?.snapshots.find(snapshot => snapshot.hash === item.snapshotHash);
    return source && ["public_government", "permitted_public"].includes(source.rights) && snapshot && item.quote.trim().length > 0 && item.locator.section.trim().length > 0 && snapshot.text.includes(item.quote) && (item.locator.page === null || snapshot.pages.includes(item.locator.page));
  });
  if (review.schemaVersion !== 1 || review.state !== pack.state || review.release !== pack.release) {
    issue("metadata_binding_invalid", []);
    return issues;
  }

  const local = pack.rules.flatMap(row => {
    const effect = row.effect;
    if (effect.kind !== "tax" || effect.taxKind !== "transfer" || Object.keys(effect.scope).length === 1) return [];
    const municipal = Boolean(effect.scope.countySubdivisionGeoid || effect.scope.placeGeoid);
    const school = Boolean(effect.scope.schoolDistrictGeoid || effect.scope.elementarySchoolDistrictGeoid || effect.scope.secondarySchoolDistrictGeoid);
    if (municipal === school || effect.formula.kind !== "rate") {
      issue("local_rate_or_scope_unsupported", [effect.componentId]);
      return [];
    }
    return [{ row, effect, rate: effect.formula, body: municipal ? "municipal" : "school" }];
  });
  for (const authority of review.authorities) {
    if (!local.some(({ row }) => row.ruleId === authority.ruleId && row.version === authority.version)) issue("metadata_binding_invalid", [authority.ruleId]);
  }

  const applicable = [];
  for (const item of local) {
    const { row, effect, rate, body } = item;
    const ids = [effect.componentId];
    const pins = review.authorities.filter(authority => authority.ruleId === row.ruleId && authority.version === row.version);
    const authority = pins.length === 1 && pins[0].kind !== "unknown" && cited(pins[0].citations) ? pins[0] : null;
    if (!authority) issue("authority_missing", ids);
    if (authority?.rateCeiling && (!validRate(authority.rateCeiling) || compare(rate, authority.rateCeiling) > 0n)) issue("component_ceiling_exceeded", ids);
    if (body === "school" && authority?.kind === "home_rule") issue("school_home_rule_invalid", ids);
    if (authority?.kind === "special_statute" && !authority.rateCeiling) issue("component_ceiling_required", ids);
    const excepted = authority?.kind === "home_rule" && body === "municipal" || authority?.kind === "special_statute" && authority.rateCeiling !== null && validRate(authority.rateCeiling);
    const truth = [evaluateScope(row.scope, input).value, evaluateScope(effect.scope, input).value, evaluateCondition(pack, row.appliesWhen, input).value];
    if (truth.includes(false)) continue;
    if (truth.includes("unknown")) {
      issue("applicability_unknown", ids);
      continue;
    }
    applicable.push({ ...item, authority, excepted });
  }

  const ids = applicable.map(item => item.effect.componentId).sort();
  const seen = new Set<string>();
  for (const item of applicable) {
    const scopeKey = JSON.stringify(Object.entries(item.effect.scope).sort(([a], [b]) => a.localeCompare(b)));
    if (seen.has(scopeKey)) issue("duplicate_levy", [item.effect.componentId]);
    seen.add(scopeKey);
  }
  const ordinary = applicable.filter(item => !item.excepted);
  const total = sum(ordinary.map(item => item.rate));
  if (total.n * 100n > total.d) issue("combined_cap_exceeded", ids);
  const municipality = applicable.filter(item => item.body === "municipal" && item.rate.numerator > 0);
  const school = applicable.filter(item => item.body === "school" && item.rate.numerator > 0);
  if (municipality.some(item => item.excepted)) {
    for (const item of school) if (!item.authority?.rateCeiling) issue("school_ceiling_required", [item.effect.componentId]);
  }
  if (municipality.length && school.length && applicable.every(item => !item.excepted)) {
    const municipalTotal = sum(municipality.map(item => item.rate)), schoolTotal = sum(school.map(item => item.rate));
    const different = municipalTotal.n * schoolTotal.d !== schoolTotal.n * municipalTotal.d;
    const agreement = municipality.length === 1 && review.agreements.some(agreement =>
      agreement.municipalityComponentId === municipality[0].effect.componentId &&
      new Set(agreement.schoolComponentIds).size === agreement.schoolComponentIds.length &&
      [...agreement.schoolComponentIds].sort().join("|") === school.map(item => item.effect.componentId).sort().join("|") && cited(agreement.citations));
    if (different && !agreement) issue("equal_shares_required", ids);
  }
  return issues;
}

describe("RLT-42 Pennsylvania local transfer-tax authority review", () => {
  it("An unsupported non-home-rule combined local rate above 1% fails review", () => {
    const { pack, review } = fixture({ numerator: 1, denominator: 100 });
    expect(reviewLocalRates(pack, review, facts)).toContainEqual({
      code: "combined_cap_exceeded", components: ["PA.fixture.municipal", "PA.fixture.school"],
    });
  });

  it("accepts equal cited LTEA halves totaling exactly 1%", () => {
    const { pack, review } = fixture();
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
  });

  it("compares exact fractions before any transaction-dollar rounding", () => {
    const { pack, review } = fixture(undefined, { numerator: 5_000_001, denominator: 1_000_000_000 });
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("combined_cap_exceeded");
  });

  it("does not exempt AI-drafted, unchecked, undated or unknown-authority numeric rows from the cap", () => {
    const { pack, review } = fixture({ numerator: 1, denominator: 100 });
    pack.rules[0].effectiveFrom = null;
    review.authorities[0].kind = "unknown";
    const codes = reviewLocalRates(pack, review, facts).map(issue => issue.code);
    expect(codes).toContain("authority_missing");
    expect(codes).toContain("combined_cap_exceeded");
  });

  it("requires an exact-component cited agreement for unequal positive LTEA shares within 1%", () => {
    const { pack, review } = fixture({ numerator: 3, denominator: 400 }, { numerator: 1, denominator: 400 });
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("equal_shares_required");
    review.agreements.push({ municipalityComponentId: "PA.fixture.municipal", schoolComponentIds: ["PA.fixture.school"], citations: [structuredClone(citation)] });
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
    review.agreements[0].schoolComponentIds = ["PA.other.school"];
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("equal_shares_required");
  });

  it("an agreement or buyer/seller allocation cannot legalize a combined rate over 1%", () => {
    const { pack, review } = fixture({ numerator: 1, denominator: 100 });
    review.agreements.push({ municipalityComponentId: "PA.fixture.municipal", schoolComponentIds: ["PA.fixture.school"], citations: [structuredClone(citation)] });
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("combined_cap_exceeded");
  });

  it("binds cited authority to the exact rule version and permitted source snapshot", () => {
    const { pack, review } = fixture();
    review.authorities[0].version = 2;
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
    review.authorities[0].version = 1;
    review.authorities[0].citations[0].snapshotHash = "0".repeat(64);
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
    review.authorities[0].citations[0] = { ...structuredClone(citation), quote: "Unretrieved legal assertion" };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("requires a citation for an agreement and rejects duplicated authority pins", () => {
    const { pack, review } = fixture({ numerator: 3, denominator: 400 }, { numerator: 1, denominator: 400 });
    review.agreements.push({ municipalityComponentId: "PA.fixture.municipal", schoolComponentIds: ["PA.fixture.school"], citations: [] });
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("equal_shares_required");
    review.authorities.push(structuredClone(review.authorities[0]));
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("municipal home-rule power never supplies the school's missing authority or rate ceiling", () => {
    const { pack, review } = fixture({ numerator: 3, denominator: 100 }, { numerator: 1, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("school_ceiling_required");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("component_ceiling_exceeded");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 100 };
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
  });

  it("school special-statute authority needs its own cited ceiling and cannot borrow municipal evidence", () => {
    const { pack, review } = fixture({ numerator: 3, denominator: 100 }, { numerator: 1, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    review.authorities[1].kind = "special_statute";
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("component_ceiling_required");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("component_ceiling_exceeded");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 100 };
    review.authorities[1].citations = [];
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("home-rule coding or name alone never grants a school exemption", () => {
    const { pack, review } = fixture();
    review.authorities[1].kind = "home_rule";
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("school_home_rule_invalid");
    review.authorities = [];
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("does not add a disjoint school levy, and cannot silently approve unknown geography", () => {
    const { pack, review } = fixture();
    const other = structuredClone(pack.rules[1]);
    other.ruleId = "PA.fixture.otherSchool";
    if (other.effect.kind !== "tax") throw new Error("Expected fixture tax");
    other.effect.componentId = "PA.fixture.otherSchool";
    other.scope.schoolDistrictGeoid = "4202970";
    other.effect.scope.schoolDistrictGeoid = "4202970";
    pack.rules.push(other);
    review.authorities.push({ ...structuredClone(review.authorities[1]), ruleId: other.ruleId });
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
    expect(reviewLocalRates(pack, review, { ...facts, "home.schoolDistrictGeoid": null }).map(issue => issue.code)).toContain("applicability_unknown");
  });

  it("detects two simultaneously applicable levy rows for the same school scope", () => {
    const { pack, review } = fixture();
    const duplicate = structuredClone(pack.rules[1]);
    duplicate.ruleId = "PA.fixture.schoolDuplicate";
    if (duplicate.effect.kind !== "tax") throw new Error("Expected fixture tax");
    duplicate.effect.componentId = "PA.fixture.schoolDuplicate";
    pack.rules.push(duplicate);
    review.authorities.push({ ...structuredClone(review.authorities[1]), ruleId: duplicate.ruleId });
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("duplicate_levy");
  });

  it("ignores explicit non-tax gap tasks and the separately additive state levy", () => {
    const { pack, review } = fixture();
    pack.rules.push(statePackSchema.parse({ ...basePack(), rules: [rule("PA.fixture.gap", { kind: "task", label: "Ask the municipality", requiredDocumentCode: null })] }).rules[0]);
    const state = structuredClone(pack.rules[0]);
    state.ruleId = "PA.fixture.state";
    state.scope = { state: "PA" };
    if (state.effect.kind !== "tax") throw new Error("Expected fixture tax");
    state.effect.scope = { state: "PA" };
    state.effect.componentId = "PA.fixture.state";
    state.effect.formula = { kind: "rate", numerator: 1, denominator: 100 };
    pack.rules.push(state);
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
  });
});
import { readFileSync } from "node:fs";

function actualRelease() {
  const directory = new URL("../../data/state-packs/PA/", import.meta.url);
  const pack = statePackSchema.parse(JSON.parse(readFileSync(new URL("2.json", directory), "utf8")));
  const review: Review = JSON.parse(readFileSync(new URL("2.evidence.json", directory), "utf8")).review;
  expect(review).toMatchObject({ schemaVersion: 1, state: "PA", release: 2, authorities: expect.any(Array), agreements: expect.any(Array) });
  return { pack, review };
}

describe("RLT-42 actual release 2 public civic scenarios, never measured household inventory", () => {
  it.each([
    ["Pittsburgh / Pittsburgh School District", "42003", "4200361000", "4219170"],
    ["Pittsburgh / Baldwin-Whitehall", "42003", "4200361000", "4202970"],
    ["Philadelphia", "42101", "4210160000", "4218990"],
    ["Shaler", "42003", "4200369584", "4221200"],
    ["Radnor", "42045", "4204563264", "4219920"],
  ])("reviews %s without inventing a numeric levy or exempting another taxing body", (_name, county, subdivision, district) => {
    const { pack, review } = actualRelease();
    const civic: Facts = {
      "home.state": confirmed("PA", "census"), "home.countyFips": confirmed(county, "census"),
      "home.countySubdivisionGeoid": confirmed(subdivision, "census"), "home.schoolDistrictGeoid": confirmed(district, "census"),
      "terms.stage": confirmed("closing"),
    };
    expect(reviewLocalRates(pack, review, civic)).toEqual([]);
    const applicable = pack.rules.filter(row => evaluateScope(row.scope, civic).value === true && evaluateCondition(pack, row.appliesWhen, civic).value === true);
    const municipality = applicable.filter(row => row.scope.countySubdivisionGeoid === subdivision && !row.scope.schoolDistrictGeoid && row.topic === "taxes");
    const school = applicable.filter(row => row.scope.schoolDistrictGeoid === district && row.topic === "taxes");
    expect(municipality).toHaveLength(1);
    expect(school).toHaveLength(1);
    expect(school[0]).toMatchObject({ effect: { kind: "task" }, effectiveFrom: null, askRole: "title" });
    expect(school[0].statement).toMatch(/Not on file.*title company/i);
    expect(school[0].citations.length).toBeGreaterThan(0);
    if (subdivision === "4210160000") {
      expect(municipality[0].effect).toMatchObject({ kind: "tax", formula: { kind: "rate", numerator: 3578, denominator: 100000 } });
    } else {
      expect(municipality[0]).toMatchObject({ effect: { kind: "task" }, effectiveFrom: null, askRole: "title" });
      expect(municipality[0].statement).toMatch(/Not on file.*title company/i);
    }
    // A place-key duplicate must not charge the same municipal levy twice.
    expect(applicable.filter(row => row.effect.kind === "tax" && row.effect.scope.placeGeoid)).toEqual([]);
  });

  it("the actual Philadelphia exception fails without its cited authority or above its own ceiling", () => {
    const { pack, review } = actualRelease();
    const civic: Facts = { "home.state": confirmed("PA", "census"), "home.countySubdivisionGeoid": confirmed("4210160000", "census") };
    expect(reviewLocalRates(pack, review, civic)).toEqual([]);
    expect(review.authorities).toHaveLength(1);
    expect(review.authorities[0]).toMatchObject({ ruleId: "PA.municipality.4210160000.transfer", version: 1, kind: "special_statute", rateCeiling: { numerator: 3578, denominator: 100000 } });
    const missing = { ...review, authorities: [] };
    expect(reviewLocalRates(pack, missing, civic).map(issue => issue.code)).toContain("combined_cap_exceeded");
    const tooLow = structuredClone(review);
    tooLow.authorities[0].rateCeiling = { numerator: 1, denominator: 100 };
    expect(reviewLocalRates(pack, tooLow, civic).map(issue => issue.code)).toContain("component_ceiling_exceeded");
  });
});
