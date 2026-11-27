import { describe, expect, it } from "vitest";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { nonTaxCostCategoryKeys } from "../../lib/cash-to-close/categories";
import { hashText, ruleContentHash, statePackSchema, type Facts, type Rule } from "../../lib/state-rules/model";
import { basePack, citation, confirmed, mdPack, period, rule, tax, taxPack } from "../fixtures/state-packs/builders";

const facts = (): Facts => ({ "home.state": confirmed("PA", "census"), "home.countyFips": confirmed("42003", "census"),
  "home.placeStatus": confirmed("not_in_place", "census"), "money.consideration": confirmed(40_000_000, "professional_confirmed"),
  "household.firstTimeBuyer": confirmed(false), "events.closing": confirmed({ on: "2026-11-27", at: null, zone: null }) });
function guidance(raw = taxPack(), values = facts()) {
  const pack = statePackSchema.parse(raw);
  const checks = pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
  return { evaluation: createRuleEngine(pack, checks).evaluateRules(values, "2026-11-27"), packs: [pack], monetaryGuidanceAllowed: true, payerMap: null };
}

describe("docs/specs/cash-to-close.md — selected RULES monetary DTO consumption", () => {
  it.each(["unloaded state", "missing state"])("blocks tax completeness for %s while retaining the RULES local gap", async missing => {
    const values: Facts = missing === "unloaded state" ? { "home.state": confirmed("MD", "census") } : {};
    const input = guidance(taxPack(), values);
    expect(input.evaluation.taxes).toBeNull();
    expect(input.evaluation.gaps.some(gap => gap.ruleId === null && gap.text === "Local rule not on file: ask your title company.")).toBe(true);
    const { estimateCashToClose } = await import("../../lib/cash-to-close/estimate");
    const estimate = estimateCashToClose({ calculatedAt: "2026-11-27T12:00:00.000Z", financing: "conventional", downPayment: { mode: "bps", value: 2000 },
      price: { kind: "entered", amountCents: 40_000_000, basisHash: "a".repeat(64),
        sourceRef: { kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null } },
      costs: [{ id: "00000000-0000-4000-8000-000000000001", category: "settlement_services", label: "Synthetic confirmed settlement fee",
        lowCents: 150_000, highCents: 150_000, timing: "settlement", basisHash: "a".repeat(64),
        sourceRef: { kind: "professional_report", providerRole: "title", sourceDate: "2026-11-27", leSection: null, leItem: null } }],
      notApplicable: nonTaxCostCategoryKeys.filter(category => category !== "settlement_services"),
      deposits: [], credits: [], noDeposits: true, noCredits: true, noAdditionalCosts: true }, input);
    expect(estimate.subtotal).toEqual({ lowCents: 8_150_000, highCents: 8_150_000 });
    expect(estimate.complete).toBe(false);
    expect(estimate.label).toBe("Known costs subtotal");
    expect(estimate.settlementFunds).toBeNull();
    expect(estimate.guidanceGaps).toContain("Local rule not on file: ask your title company.");
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.lines).toEqual([]);
    expect(result.references).toEqual([]);
    expect(result.gaps).toContain("State and local taxes and fees: Not on file · Ask your title company");
    expect(result.guidanceGaps).toContain("Local rule not on file: ask your title company.");
  });

  it("denying monetary guidance adds the fixed blocking gap even when real-engine tax coverage is otherwise complete", async () => {
    const raw = taxPack();
    for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }]) for (const taxKind of ["transfer", "recordation", "excise"])
      raw.coverage.taxes.push({ scope, taxKind, componentIds: "countyFips" in scope || taxKind !== "transfer" ? [] : ["PA.state.transfer"],
        zero: "countyFips" in scope || taxKind !== "transfer", citations: [citation], reason: "Synthetic exact coverage only" });
    const input = guidance(raw);
    expect(input.evaluation.taxes).toMatchObject({ gaps: [], conflicts: [], buyerCents: 200_000 });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    expect(projectRuleCosts(input).gaps).toEqual([]);
    const denied = projectRuleCosts({ ...input, monetaryGuidanceAllowed: false });
    expect(denied.gaps).toEqual(["State and local taxes and fees: Not on file · Ask your title company"]);
    expect(denied.lines).toEqual([]);
    expect(denied.references[0]).toMatchObject({ amountCents: null, buyerCents: null, included: false });
  });

  it.each(["eligible", "unknown"] as const)("retains distinct exemption authority and its local liability citation binding when %s", async eligibility => {
    const raw = mdPack(); raw.rules = [raw.rules[0]];
    raw.rules[0].effectiveFrom = "2020-01-01";
    const quote = "Synthetic exemption assigns this liability to the seller.";
    const text = `Surrounding fixture evidence is not a reference payload.\n\n${quote}`;
    const exemptionCitation = { sourceId: "synthetic.exemption", snapshotHash: hashText(text),
      locator: { section: "Synthetic exemption authority", page: null }, quote };
    raw.sources.push({ ...raw.sources[0], sourceId: exemptionCitation.sourceId, url: "https://example.invalid/seller-liability",
      publisher: "Synthetic exemption author", snapshots: [{ text, hash: exemptionCitation.snapshotHash, retrievedAt: "2021-03-04T05:06:07Z", pages: [] }] });
    const effect = raw.rules[0].effect as Extract<Rule["effect"], { kind: "tax" }>;
    effect.exemptions[0].citations = [exemptionCitation];
    const input = guidance(raw, { ...facts(), "home.state": confirmed("MD", "census"), "home.countyFips": confirmed("24001", "census"),
      "household.primaryResidence": confirmed(true), "terms.improvedResidential": confirmed(true),
      "taxAttestations.mdFirstTimeBuyer": confirmed(eligibility, "professional_confirmed") });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input), reference = result.references[0];
    expect(reference.citations).toEqual([citation, exemptionCitation]);
    expect(reference).toMatchObject({ exemptions: [{ exemptionId: "mdFirstTimeBuyer", citations: [exemptionCitation],
      liabilityOverride: { citationIndex: 0, overridableByAgreement: false, split: { buyerNumerator: 0, sellerNumerator: 1 } } }] });
    if (eligibility === "eligible") expect(reference).toMatchObject({ appliedExemption: "mdFirstTimeBuyer", buyerCents: 0,
      statutoryLiability: { citationIndex: 0, overridableByAgreement: false } });
    else expect(reference).toMatchObject({ appliedExemption: null,
      possible: [expect.objectContaining({ exemptionId: "mdFirstTimeBuyer", statutoryLiability: { ...effect.exemptions[0].liabilityOverride } })] });
    expect(reference).toMatchObject({ effectiveFrom: "2020-01-01", sources: [
      { ...citation, url: raw.sources[0].url, publisher: raw.sources[0].publisher, retrievedAt: raw.sources[0].snapshots[0].retrievedAt },
      { ...exemptionCitation, url: "https://example.invalid/seller-liability", publisher: "Synthetic exemption author", retrievedAt: "2021-03-04T05:06:07Z" },
    ] });
    expect(JSON.stringify(reference)).not.toContain("Surrounding fixture evidence");
  });

  it("preserves exact public source metadata independently of an effective date, with explicit missing pin metadata", async () => {
    const input = guidance();
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    expect(projectRuleCosts(input).references[0]).toMatchObject({ effectiveFrom: "2020-01-01", sources: [{ ...citation,
      url: "https://example.invalid/fixture-only", publisher: "Fixture author", retrievedAt: "2026-11-12T12:00:00Z" }] });
    input.packs[0].sources[0].snapshots[0].hash = "f".repeat(64);
    expect(projectRuleCosts(input).references[0]).toMatchObject({ sources: [{ ...citation, url: null, publisher: null, retrievedAt: null }] });
  });

  it("retains an independent known buyer share when another component makes the aggregate allocation unknown", async () => {
    const pack = taxPack();
    pack.rules.push(rule("PA.second.tax", tax("PA.second.transfer", { customarySplit: null }), { topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    const input = guidance(pack);
    expect(input.evaluation.taxes).toMatchObject({ buyerCents: null });
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.lines).toMatchObject([{ componentId: "PA.state.transfer", category: "transfer_taxes", lowCents: 200_000, highCents: 200_000, timing: "settlement" }]);
    expect(result.references.find(row => row.componentId === "PA.state.transfer")).toMatchObject({ buyerCents: 200_000, ordinaryCents: 400_000,
      amountCents: 400_000, allocationBasis: "customary", statutoryLiability: null, citations: [citation] });
    expect(result.gaps).toContain("Local rule not on file: ask your title company.");
  });

  it("uses only post-combination tax lines and never resurrects a replaced original proposal", async () => {
    const pack = taxPack();
    pack.rules.push(rule("PA.replacement.tax", tax("PA.replacement.transfer", { formula: { kind: "rate", numerator: 2, denominator: 100 },
      combination: { groupId: "PA.transfer", mode: "replace", replacesComponentIds: ["PA.state.transfer"] } }),
    { topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    const input = guidance(pack);
    expect(input.evaluation.taxes?.lines.map(row => row.componentId)).toEqual(["PA.replacement.transfer"]);
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    expect(projectRuleCosts(input).lines).toMatchObject([{ componentId: "PA.replacement.transfer", lowCents: 400_000, highCents: 400_000 }]);
  });

  it("denied monetary guidance redacts transaction numbers even in reference alternatives while retaining evidence and gaps", async () => {
    const values = facts(); values["household.firstTimeBuyer"] = confirmed(true); values["taxAttestations.firstTime"] = confirmed("unknown", "professional_confirmed");
    const input = guidance(taxPack(), values);
    expect(input.evaluation.taxes?.lines[0].possible.length).toBeGreaterThan(0);
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts({ ...input, monetaryGuidanceAllowed: false });
    expect(result.lines).toEqual([]);
    expect(result.references[0]).toMatchObject({ componentId: "PA.state.transfer", buyerCents: null, sellerCents: null, ordinaryCents: null, amountCents: null, possible: [], allocationBasis: null, effectiveOn: null, assumptions: [], citations: [citation] });
    expect(result.gaps.length).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain("400000");
  });

  it("keeps negotiated allocation and possible exemptions as RULES metadata rather than recomputing a split or a range", async () => {
    const values = facts(); values["terms.stateBuyerBps"] = confirmed(2500); values["household.firstTimeBuyer"] = confirmed(true);
    const input = guidance(taxPack(), values);
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.lines[0]).toMatchObject({ lowCents: 100_000, highCents: 100_000 });
    expect(result.references[0]).toMatchObject({ allocationBasis: "negotiated", negotiatedBuyerBpsFact: "terms.stateBuyerBps", buyerCents: 100_000,
      sellerCents: 300_000, possible: [expect.objectContaining({ amountCents: 0, confirmed: false })] });
  });

  it("preserves the selected stale version's gap without falling back to an older calculated tax", async () => {
    const pack = taxPack();
    pack.rules.push({ ...pack.rules[0], version: 2, effectiveFrom: "2026-01-01" });
    const input = guidance(pack);
    input.packs[0].rules[1].status = "needs-re-check";
    input.evaluation = createRuleEngine(input.packs[0], input.packs[0].rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }))).evaluateRules(facts(), "2026-11-27");
    expect(input.evaluation.taxes?.lines).toEqual([]);
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.lines).toEqual([]);
    expect(result.gaps.some(gap => gap.includes("selected version 2"))).toBe(true);
  });

  it("a fee's recipient and credited-at-closing flag never create an inferred buyer cost or deduction", async () => {
    const pack = taxPack(); pack.rules = [rule("PA.fixture.fee", { kind: "fee", amount: { fixedCents: 45_001 }, recipient: "seller",
      refundable: "conditional", creditedAtClosing: "yes", paymentPeriodRuleId: null }, { topic: "taxes", phase: "closing", askRole: "title" })];
    pack.facts = pack.facts.filter(fact => fact.key !== "taxAttestations.firstTime");
    const input = guidance(pack);
    const { projectRuleCosts, ruleFeeGap } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.lines).toEqual([]);
    expect(result.references[0]).toMatchObject({ kind: "fee", buyerCents: null, fee: { amountCents: 45_001, recipient: "seller", refundable: "conditional", creditedAtClosing: "yes" } });
    expect(result.gaps).toContain(ruleFeeGap("PA.fixture.fee", 1));
  });

  it("Rule data changes need no state branch.", async () => {
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const maryland = mdPack(); maryland.rules = [maryland.rules[0]];
    maryland.rules[0].effectiveFrom = "2020-01-01"; // Synthetic boundary, not an asserted law date.
    const mdFacts = { ...facts(), "home.state": confirmed("MD", "census"), "home.countyFips": confirmed("24001", "census"), "household.primaryResidence": confirmed(true),
      "terms.improvedResidential": confirmed(true), "taxAttestations.mdFirstTimeBuyer": confirmed("eligible", "professional_confirmed") };
    const md = projectRuleCosts(guidance(maryland, mdFacts));
    expect(md.lines[0]).toMatchObject({ lowCents: 0, highCents: 0 });
    expect(md.references[0]).toMatchObject({ amountCents: 100_000, buyerCents: 0, sellerCents: 100_000,
      statutoryLiability: { overridableByAgreement: false, split: { buyerNumerator: 0, sellerNumerator: 1 } } });

    for (const state of ["NC", "OH"]) {
      const raw = basePack(state), moneyKey = `money.${state.toLowerCase()}FixtureAmount`;
      raw.facts.push({ key: moneyKey, type: "money", label: "Synthetic confirmed fee", askRole: "title", min: 0, max: Number.MAX_SAFE_INTEGER });
      raw.rules.push(rule(`${state}.unfamiliar.provider-fee`, { kind: "fee", amount: { fact: moneyKey }, recipient: "seller",
        refundable: "conditional", creditedAtClosing: "yes", paymentPeriodRuleId: null }, { topic: "taxes", phase: "closing", askRole: "title" }));
      const projected = projectRuleCosts(guidance(raw, { "home.state": confirmed(state, "census"), [moneyKey]: confirmed(17_003, "professional_confirmed") }));
      expect(projected.lines).toEqual([]); // Recipient is still not allocation or confirmed price credit.
      expect(projected.references[0]).toMatchObject({ ruleId: `${state}.unfamiliar.provider-fee`, fee: { amountCents: 17_003, recipient: "seller", creditedAtClosing: "yes" } });
    }

    const local = taxPack();
    local.rules.push(rule("PA.synthetic.municipal", tax("PA.synthetic.municipal", { scope: { state: "PA", countySubdivisionGeoid: "4200300001" },
      formula: { kind: "rate", numerator: 2, denominator: 100 } }), { scope: { state: "PA", countySubdivisionGeoid: "4200300001" },
      topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    const selected = projectRuleCosts(guidance(local, { ...facts(), "home.countySubdivisionGeoid": confirmed("4200300001", "census") }));
    expect(selected.lines.map(line => line.lowCents)).toEqual([200_000, 400_000]);
    const other = projectRuleCosts(guidance(local, { ...facts(), "home.countySubdivisionGeoid": confirmed("4200300002", "census") }));
    expect(other.lines.map(line => line.lowCents)).toEqual([200_000]);

    // Entirely synthetic arithmetic/geography controls, not published PA rates or authority.
    const syntheticCity = structuredClone(local);
    (syntheticCity.rules[1].effect as Extract<Rule["effect"], { kind: "tax" }>).formula = { kind: "rate", numerator: 3578, denominator: 100000 };
    const cityFacts = { ...facts(), "home.countySubdivisionGeoid": confirmed("4200300001", "census") };
    const city = projectRuleCosts(guidance(syntheticCity, cityFacts));
    expect(city.lines.map(line => line.lowCents)).toEqual([200_000, 715_600]);
    expect(city.lines.reduce((sum, line) => sum + line.lowCents, 0)).toBe(915_600);
    for (const [district, numerator] of [["4200001", 1], ["4200002", 3]] as const) {
      const scope = { state: "PA", schoolDistrictGeoid: district };
      syntheticCity.rules.push(rule(`PA.synthetic.school.${district}`, tax(`PA.synthetic.school.${district}`, {
        scope, formula: { kind: "rate", numerator, denominator: 1000 } }),
      { scope, topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    }
    for (const [district, schoolCents] of [["4200001", 20_000], ["4200002", 60_000]] as const) {
      const result = projectRuleCosts(guidance(syntheticCity, { ...cityFacts, "home.schoolDistrictGeoid": confirmed(district, "census") }));
      expect(result.lines.map(line => line.lowCents)).toEqual([200_000, 715_600, schoolCents]);
      expect(result.lines.filter(line => line.componentId.startsWith("PA.synthetic.school.")))
        .toMatchObject([{ componentId: `PA.synthetic.school.${district}`, lowCents: schoolCents }]);
    }
    for (const missing of ["money.consideration", "events.closing"] as const) {
      const values = facts(); delete values[missing];
      const result = projectRuleCosts(guidance(taxPack(), values));
      expect(result.lines).toEqual([]);
      expect(result.references.every(reference => reference.amountCents === null && reference.buyerCents === null)).toBe(true);
      expect(result.gaps.length).toBeGreaterThan(0);
    }
    const nonplace = taxPack();
    const placeScope = { state: "PA", placeGeoid: "4200001" };
    nonplace.rules.push(rule("PA.synthetic.incorporated-city", tax("PA.synthetic.incorporated-city", { scope: placeScope }),
      { scope: placeScope, topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    expect(projectRuleCosts(guidance(nonplace)).lines).toMatchObject([{ componentId: "PA.state.transfer", lowCents: 200_000 }]);

    const conflict = taxPack();
    for (const suffix of ["first", "second"]) conflict.rules.push(rule(`PA.synthetic.${suffix}`, tax(`PA.synthetic.${suffix}`, {
      combination: { groupId: "PA.transfer", mode: "replace", replacesComponentIds: ["PA.state.transfer"] } }),
    { topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
    const conflicted = projectRuleCosts(guidance(conflict));
    expect(conflicted.lines).toEqual([]);
    expect(conflicted.references.every(reference => reference.amountCents === null && reference.buyerCents === null)).toBe(true);
    expect(conflicted.gaps).toContain("Not on file: ask your title company to resolve ambiguous components or replacement conflicts.");
  });

  it("unrelated period and topic asks remain guidance gaps without vetoing a fully covered numeric tax result", async () => {
    const pack = taxPack();
    pack.facts.push({ key: "events.contractEffective", type: "event", label: "Contract date", countsFromKey: "contract_effective", askRole: "agent" });
    pack.rules.push(rule("PA.fixture.period", period()));
    for (const scope of [{ state: "PA" }, { state: "PA", countyFips: "42003" }]) for (const taxKind of ["transfer", "recordation", "excise"])
      pack.coverage.taxes.push({ scope, taxKind, componentIds: "countyFips" in scope || taxKind !== "transfer" ? [] : ["PA.state.transfer"],
        zero: "countyFips" in scope || taxKind !== "transfer", citations: [citation], reason: "Synthetic exact coverage only" });
    const input = guidance(pack);
    expect(input.evaluation.taxes?.gaps).toEqual([]);
    const { projectRuleCosts } = await import("../../lib/cash-to-close/rules");
    const result = projectRuleCosts(input);
    expect(result.gaps).toEqual([]);
    expect(result.guidanceGaps?.some(gap => gap.includes("Contract date"))).toBe(true);
    expect(result.lines[0].lowCents).toBe(200_000);
  });
});
