import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hashText, statePackSchema, type Citation, type Facts, type Rule, type StatePack } from "@/lib/state-rules/model";
import { evaluateCondition, evaluateScope } from "@/lib/state-rules/conditions";
import { selectRuleVersionAtDate } from "@/lib/state-rules/selection";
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
type AuthorityKind = Exclude<Review["authorities"][number]["kind"], "unknown">;
type AuthorityCatalog = Record<AuthorityKind, Citation[]>;
const powerQuotes = {
  ltea: "Synthetic local taxing bodies may levy within their combined limit.",
  home_rule: "Synthetic municipal charter grants only the municipality its separate rate power.",
  special_statute: "Synthetic statute grants the specified taxing body its own exceptional rate power.",
};
const unrelatedQuote = "Synthetic planning reminder, with no grant of taxing power.";
const specialScopeQuote = "Synthetic enumerated taxing bodies alone qualify for the exceptional power.";
const powerText = [...Object.values(powerQuotes), unrelatedQuote, specialScopeQuote].join("\n");
const fixtureCatalog: AuthorityCatalog = Object.fromEntries(Object.entries(powerQuotes).map(([kind, quote]) =>
  [kind, [{ sourceId: "synthetic-powers", snapshotHash: hashText(powerText), locator: { section: kind, page: null }, quote }]],
)) as AuthorityCatalog;
fixtureCatalog.special_statute.push({ sourceId: "synthetic-powers", snapshotHash: hashText(powerText), locator: { section: "special_scope", page: null }, quote: specialScopeQuote });

function powerFixture(municipal?: Rate, school?: Rate) { return fixture(municipal, school); }

function isLocalTransfer(row: Rule) {
  return row.effect.kind === "tax" && row.effect.taxKind === "transfer" && Object.keys(row.effect.scope).length > 1;
}
function scenarioVersions(pack: StatePack, input: Facts) {
  const groups = new Map<string, Rule[]>();
  for (const row of pack.rules.filter(isLocalTransfer)) groups.set(row.ruleId, [...(groups.get(row.ruleId) ?? []), row]);
  return [...groups.values()].flatMap(group => {
    const selector = group[0].effectiveAt;
    const event = selector === "as_of" ? undefined : input[selector.eventKey]?.value as { on?: string } | undefined;
    const selected = selectRuleVersionAtDate(group, event?.on ?? "2026-11-26");
    return selected ? [selected] : [];
  });
}

function reviewAllScenarios(pack: StatePack, review: Review, scenarios: Facts[]): Issue[] {
  const issues = scenarios.flatMap(input => reviewLocalRates(pack, review, input));
  const represented = new Set(scenarios.flatMap(input => scenarioVersions(pack, input).filter(row =>
    row.effect.kind === "tax" && evaluateScope(row.scope, input).value === true && evaluateScope(row.effect.scope, input).value === true && evaluateCondition(pack, row.appliesWhen, input).value === true,
  ).map(row => `${row.ruleId}:${row.version}`)));
  for (const row of pack.rules.filter(isLocalTransfer)) if (!represented.has(`${row.ruleId}:${row.version}`)) issues.push({ code: "unrepresented_component", components: [`${row.ruleId}:${row.version}`] });
  return issues;
}

const facts: Facts = {
  "home.state": confirmed("PA", "census"),
  "home.countyFips": confirmed("42003", "census"),
  "home.countySubdivisionGeoid": confirmed("4200361000", "census"),
  "home.schoolDistrictGeoid": confirmed("4219170", "census"),
};

function fixture(municipal: Rate = { numerator: 1, denominator: 200 }, school: Rate = { numerator: 1, denominator: 200 }) {
  const raw = basePack();
  raw.release = 2;
  raw.sources.push({ sourceId: "synthetic-powers", url: "https://example.invalid/fixture-powers", publisher: "Fixture author",
    rights: "permitted_public", permissionNotes: "Synthetic test-only taxing powers; no actual legal authority.", synthetic: true,
    snapshots: [{ text: powerText, hash: hashText(powerText), retrievedAt: "2026-11-12T12:00:00Z", pages: [] }] });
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
    authorities: pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, kind: "ltea", citations: structuredClone(fixtureCatalog.ltea), rateCeiling: null })),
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
  const samePin = (a: Citation, b: Citation) => a.sourceId === b.sourceId && a.snapshotHash === b.snapshotHash && a.quote === b.quote && a.locator.section === b.locator.section && a.locator.page === b.locator.page;
  const catalog = pack.fixtureOnly ? fixtureCatalog : actualAuthorityCatalog;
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

  const selected = new Set(scenarioVersions(pack, input).map(row => `${row.ruleId}:${row.version}`));
  const applicable = [];
  for (const item of local) {
    const { row, effect, rate, body } = item;
    const ids = [effect.componentId];
    const pins = review.authorities.filter(authority => authority.ruleId === row.ruleId && authority.version === row.version);
    const pin = pins.length === 1 && pins[0].kind !== "unknown" ? pins[0] : null;
    const required = pin && pin.kind !== "unknown" ? catalog[pin.kind] : [];
    const circular = pin?.citations.some(item => row.citations.some(rate => item.sourceId === rate.sourceId && item.quote === rate.quote));
    const authority = pin && required.length > 0 && required.every(expected => pin.citations.some(item => samePin(item, expected))) && cited(pin.citations) && !circular ? pin : null;
    if (!authority) issue("authority_missing", ids);
    if (authority?.rateCeiling && (!validRate(authority.rateCeiling) || compare(rate, authority.rateCeiling) > 0n)) issue("component_ceiling_exceeded", ids);
    if (body === "school" && authority?.kind === "home_rule") issue("school_home_rule_invalid", ids);
    if (authority?.kind === "special_statute" && !authority.rateCeiling) issue("component_ceiling_required", ids);
    const excepted = authority?.kind === "home_rule" && body === "municipal" || authority?.kind === "special_statute" && authority.rateCeiling !== null && validRate(authority.rateCeiling);
    if (!selected.has(`${row.ruleId}:${row.version}`)) continue;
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
    review.authorities[0].citations = structuredClone(fixtureCatalog.home_rule);
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("school_ceiling_required");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("component_ceiling_exceeded");
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 100 };
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
  });

  it("school special-statute authority needs its own cited ceiling and cannot borrow municipal evidence", () => {
    const { pack, review } = fixture({ numerator: 3, denominator: 100 }, { numerator: 1, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    review.authorities[0].citations = structuredClone(fixtureCatalog.home_rule);
    review.authorities[1].kind = "special_statute";
    review.authorities[1].citations = structuredClone(fixtureCatalog.special_statute);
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
    review.authorities[1].citations = structuredClone(fixtureCatalog.home_rule);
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

describe("RLT-42 review fixes: provision binding, exhaustive scenarios and historical versions", () => {
  it("rejects a circular rate citation even when it exactly matches the rule's rate source and quote", () => {
    const { pack, review } = powerFixture({ numerator: 3, denominator: 100 });
    review.authorities[0].kind = "special_statute";
    review.authorities[0].rateCeiling = { numerator: 3, denominator: 100 };
    review.authorities[0].citations = structuredClone(pack.rules[0].citations);
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("rejects a real source quotation assigned to the wrong authority kind", () => {
    const { pack, review } = powerFixture({ numerator: 3, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    // The cited provision is LTEA, despite the annotation claiming home-rule.
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("rejects an unrelated permitted quotation as home-rule authority", () => {
    const { pack, review } = powerFixture({ numerator: 3, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    review.authorities[0].citations = [{ sourceId: "synthetic-powers", snapshotHash: hashText(powerText), locator: { section: "unrelated", page: null }, quote: unrelatedQuote }];
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("rejects a rate quotation appended to otherwise valid home-rule provision evidence", () => {
    const { pack, review } = powerFixture({ numerator: 3, denominator: 100 });
    review.authorities[0].kind = "home_rule";
    review.authorities[0].citations = [...structuredClone(fixtureCatalog.home_rule), ...structuredClone(pack.rules[0].citations)];
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("requires every independent provision for a special-statute exception", () => {
    const { pack, review } = powerFixture({ numerator: 3, denominator: 100 });
    review.authorities[0].kind = "special_statute";
    review.authorities[0].citations = structuredClone(fixtureCatalog.special_statute);
    review.authorities[0].rateCeiling = { numerator: 3, denominator: 100 };
    review.authorities[1].rateCeiling = { numerator: 1, denominator: 200 };
    expect(reviewLocalRates(pack, review, facts)).toEqual([]);
    review.authorities[0].citations.pop();
    expect(reviewLocalRates(pack, review, facts).map(issue => issue.code)).toContain("authority_missing");
  });

  it("fails when an added sixth jurisdiction's numeric component has no review scenario", () => {
    const { pack, review } = powerFixture();
    const sixth = structuredClone(pack.rules[0]);
    sixth.ruleId = "PA.fixture.sixth";
    sixth.scope = { state: "PA", countySubdivisionGeoid: "4200362000" };
    if (sixth.effect.kind !== "tax") throw new Error("Expected fixture tax");
    sixth.effect.componentId = "PA.fixture.sixth";
    sixth.effect.scope = structuredClone(sixth.scope);
    pack.rules.push(sixth);
    review.authorities.push({ ...structuredClone(review.authorities[0]), ruleId: sixth.ruleId });
    expect(reviewAllScenarios(pack, review, [facts])).toContainEqual({ code: "unrepresented_component", components: ["PA.fixture.sixth:1"] });
  });

  it("reviews legitimate before/after rate versions without adding both historical levies", () => {
    const { pack, review } = powerFixture();
    for (const row of [...pack.rules]) {
      const next = structuredClone(row);
      next.version = 2;
      next.effectiveFrom = "2026-07-01";
      if (next.effect.kind !== "tax") throw new Error("Expected fixture tax");
      next.effect.formula = { kind: "rate", numerator: 1, denominator: 400 };
      pack.rules.push(next);
      review.authorities.push({ ...structuredClone(review.authorities.find(pin => pin.ruleId === row.ruleId)!), version: 2 });
    }
    const before = { ...facts, "events.closingPlanned": confirmed({ on: "2026-06-30", at: null, zone: null }) };
    const after = { ...facts, "events.closingPlanned": confirmed({ on: "2026-07-01", at: null, zone: null }) };
    expect(reviewLocalRates(pack, review, before)).toEqual([]);
    expect(reviewLocalRates(pack, review, after)).toEqual([]);
    expect(reviewAllScenarios(pack, review, [before, after])).toEqual([]);
  });
});
// Independently reviewed statutory authority pins belong here, never copied
// from a candidate's rate annotations. Empty kinds grant no exceptional power.
const actualAuthorityCatalog: AuthorityCatalog = { ltea: [], home_rule: [], special_statute: [] };

function actualRelease() {
  const directory = new URL("../../data/state-packs/PA/", import.meta.url);
  const pack = statePackSchema.parse(JSON.parse(readFileSync(new URL("2.json", directory), "utf8")));
  const review: Review = JSON.parse(readFileSync(new URL("2.evidence.json", directory), "utf8")).review;
  expect(review).toMatchObject({ schemaVersion: 1, state: "PA", release: 2, authorities: expect.any(Array), agreements: expect.any(Array) });
  return { pack, review };
}

const civicLocations = [
    ["Pittsburgh / Pittsburgh School District", "42003", "4200361000", "4219170"],
    ["Pittsburgh / Baldwin-Whitehall", "42003", "4200361000", "4202970"],
    ["Philadelphia", "42101", "4210160000", "4218990"],
    ["Shaler", "42003", "4200369584", "4221200"],
    ["Radnor", "42045", "4204563264", "4219920"],
  ] as const;
function civicFacts(county: string, subdivision: string, district: string): Facts {
  return {
    "home.state": confirmed("PA", "census"), "home.countyFips": confirmed(county, "census"),
    "home.countySubdivisionGeoid": confirmed(subdivision, "census"), "home.schoolDistrictGeoid": confirmed(district, "census"),
    "terms.stage": confirmed("closing"),
  };
}
describe("RLT-42 actual release 2 public civic scenarios, never measured household inventory", () => {
  it("reviews every local numeric rule/version, failing any component omitted by the public scenario inventory", () => {
    const { pack, review } = actualRelease();
    expect(reviewAllScenarios(pack, review, civicLocations.map(([, county, subdivision, district]) => civicFacts(county, subdivision, district)))).toEqual([]);
  });

  it.each(civicLocations)("reviews %s without inventing a numeric levy or exempting another taxing body", (_name, county, subdivision, district) => {
    const { pack, review } = actualRelease();
    const civic = civicFacts(county, subdivision, district);
    expect(reviewLocalRates(pack, review, civic)).toEqual([]);
    const applicable = pack.rules.filter(row => evaluateScope(row.scope, civic).value === true && evaluateCondition(pack, row.appliesWhen, civic).value === true);
    const municipality = applicable.filter(row => row.scope.countySubdivisionGeoid === subdivision && !row.scope.schoolDistrictGeoid && row.topic === "taxes");
    const school = applicable.filter(row => row.scope.schoolDistrictGeoid === district && row.topic === "taxes");
    expect(municipality).toHaveLength(1);
    expect(school).toHaveLength(1);
    expect(school[0]).toMatchObject({ effect: { kind: "task" }, effectiveFrom: null, askRole: "title" });
    expect(school[0].statement).toMatch(/Not on file.*title company/i);
    expect(school[0].citations.length).toBeGreaterThan(0);
    expect(municipality[0]).toMatchObject({ effect: { kind: "task" }, effectiveFrom: null, askRole: "title" });
    expect(municipality[0].statement).toMatch(/Not on file.*title company/i);
    expect(municipality[0].citations.length).toBeGreaterThan(0);
    // A place-key duplicate must not charge the same municipal levy twice.
    expect(applicable.filter(row => row.effect.kind === "tax" && row.effect.scope.placeGeoid)).toEqual([]);
  });

  it("rejects an injected Philadelphia numeric exception supported only by its own ordinance rate quotation", () => {
    const { pack, review } = actualRelease();
    const civic = civicFacts("42101", "4210160000", "4218990");
    expect(reviewLocalRates(pack, review, civic)).toEqual([]);
    expect(pack.rules.filter(row => row.effect.kind === "tax").every(row => Object.keys(row.scope).length === 1)).toBe(true);
    expect(review.authorities).toEqual([]);
    const gap = pack.rules.find(row => row.ruleId === "PA.municipality.4210160000.transfer-review");
    expect(gap?.effect.kind).toBe("task");
    if (!gap) throw new Error("Missing Philadelphia gap task");
    const rateCitation = gap.citations.find(item => item.sourceId === "PA.public.philadelphia-transfer");
    expect(rateCitation).toBeDefined();
    if (!rateCitation) throw new Error("Missing retained ordinance evidence");
    const numeric = statePackSchema.parse({ ...pack, rules: [
      ...pack.rules,
      { ...gap, ruleId: "PA.fixture.injectedPhiladelphia", effect: tax("PA.fixture.injectedPhiladelphia", {
        scope: gap.scope, basis: { fact: "money.localTransferTaxable" }, effectiveDateEvent: "events.closingPlanned",
        formula: { kind: "rate", numerator: 3578, denominator: 100000 },
      }), effectiveAt: { eventKey: "events.closingPlanned" }, citations: [rateCitation] },
    ] });
    const circular: Review = { ...review, authorities: [{ ruleId: "PA.fixture.injectedPhiladelphia", version: 1, kind: "special_statute",
      citations: [rateCitation], rateCeiling: { numerator: 3578, denominator: 100000 } }] };
    const codes = reviewAllScenarios(numeric, circular, civicLocations.map(([, county, subdivision, district]) => civicFacts(county, subdivision, district))).map(issue => issue.code);
    expect(codes).toContain("authority_missing");
    expect(codes).toContain("combined_cap_exceeded");
  });
});
