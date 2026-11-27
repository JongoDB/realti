import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import pa from "../../data/state-packs/PA/3.json";
import { statePackSchema } from "../../lib/state-rules/model";

// Independent acceptance list from the approved COST spec, not parser defaults.
const expectedKeys = [
  "title_bundle", "owner_title_policy", "lender_title_policy", "title_search", "title_add_ons",
  "recording_services", "loan_origination", "discount_points", "appraisal", "other_lender_services",
  "prepaid_property_taxes", "property_tax_adjustments", "prepaid_homeowners_insurance", "prepaid_interest", "initial_escrow",
  "association_transfer", "association_certificate", "association_contribution", "association_prorated_dues",
  "inspections", "agent_services", "attorney_services", "survey", "settlement_services", "other_settlement_costs",
];

describe("docs/specs/cash-to-close.md and docs/specs/state-pa.md: PA residential customary payers", () => {
  it("Every COST line has a cited residential custom or an explicit [] payer gap", async () => {
    const text = readFileSync(new URL("../../data/cost-payers/PA.json", import.meta.url), "utf8");
    const { parseCostPayerMapJson, validateCostPayerReferences } = await import("../../lib/cost-payers/model");
    const value = validateCostPayerReferences(parseCostPayerMapJson(text), statePackSchema.parse(pa));
    const { nonTaxCostCategoryKeys, costCategoryKeys, taxCostCategoryKeys } = await import("../../lib/cash-to-close/categories");
    expect([...nonTaxCostCategoryKeys].sort()).toEqual([...expectedKeys].sort());
    expect(new Set(costCategoryKeys).size).toBe(28);
    expect([...taxCostCategoryKeys]).toEqual(["transfer_taxes", "recordation_taxes", "excise_taxes"]);
    expect(value.schemaVersion).toBe(1);
    expect(value.state).toBe("PA");
    expect(Object.keys(value.rulesByCategory).sort()).toEqual([...expectedKeys].sort());
    const pack = statePackSchema.parse(pa);
    for (const key of nonTaxCostCategoryKeys) {
      const ids = value.rulesByCategory[key];
      expect(Array.isArray(ids), key).toBe(true);
      if (ids.length === 0) { expect(ids, `${key}: explicit gap, never a zero charge`).toEqual([]); continue; }
      for (const id of ids) {
        const rules = pack.rules.filter(rule => rule.ruleId === id);
        expect(rules.length, `${key}: referenced residential custom`).toBeGreaterThan(0);
        for (const rule of rules) {
          expect(rule).toMatchObject({ authorityKind: "custom", phase: "closing", effect: { kind: "task" }, scope: { state: "PA" } });
          expect(rule.citations.length).toBeGreaterThan(0);
        }
      }
    }
  });
  it("keeps all researched categories as explicit gaps without claiming a customary payer", async () => {
    const { parseCostPayerMapJson, validateCostPayerReferences } = await import("../../lib/cost-payers/model");
    const map = validateCostPayerReferences(parseCostPayerMapJson(readFileSync(new URL("../../data/cost-payers/PA.json", import.meta.url), "utf8")), statePackSchema.parse(pa));
    expect(Object.values(map.rulesByCategory)).toHaveLength(25);
    expect(Object.values(map.rulesByCategory).every(ids => ids.length === 0)).toBe(true);
    expect(Object.keys(map).sort()).toEqual(["rulesByCategory", "schemaVersion", "state"]);
  });

  it("keeps research receipts and gap reasons separate from the references-only runtime map", () => {
    const evidence = JSON.parse(readFileSync(new URL("../../data/cost-payers/PA.evidence.json", import.meta.url), "utf8")) as {
      retrievals: { retrievalId: string; url: string; method: string; status: number; checkedAtUtc: string; rawSha256: string; bytes: number; customaryPayerEvidence: boolean }[];
      categoryGaps: { category: string; ruleIds: string[]; result: string; reason: string; reviewedContextRetrievalIds: string[]; customEffectiveFrom: null; followUp: string }[];
    };
    expect(evidence.retrievals).toHaveLength(20);
    const ids = new Set(evidence.retrievals.map(row => row.retrievalId));
    expect(ids.size).toBe(20);
    for (const row of evidence.retrievals) {
      expect(row.method).toBe("GET");
      expect(new URL(row.url).protocol).toBe("https:");
      expect(row.status).toBe(200);
      expect(row.rawSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(row.checkedAtUtc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
      expect(row.bytes).toBeGreaterThan(0);
      expect(row.customaryPayerEvidence).toBe(false);
    }
    expect(evidence.categoryGaps.map(row => row.category).sort()).toEqual([...expectedKeys].sort());
    for (const row of evidence.categoryGaps) {
      expect(row.ruleIds).toEqual([]);
      expect(row.result).toBe("gap");
      expect(row.reason.length).toBeGreaterThan(0);
      expect(row.customEffectiveFrom).toBeNull();
      expect(row.followUp).toBe("Customary payer: Not on file · Ask your title company");
      expect(row.reviewedContextRetrievalIds.length).toBeGreaterThan(0);
      expect(row.reviewedContextRetrievalIds.every(id => ids.has(id))).toBe(true);
    }
  });

});
