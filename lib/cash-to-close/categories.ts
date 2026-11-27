// National COST entry keys only. Funding, deposits and credits are separate
// intake values; this module defines no amounts, allocations or payer defaults.
export const nonTaxCostCategoryKeys = Object.freeze([
  "title_bundle", "owner_title_policy", "lender_title_policy", "title_search", "title_add_ons",
  "recording_services", "loan_origination", "discount_points", "appraisal", "other_lender_services",
  "prepaid_property_taxes", "property_tax_adjustments", "prepaid_homeowners_insurance", "prepaid_interest", "initial_escrow",
  "association_transfer", "association_certificate", "association_contribution", "association_prorated_dues",
  "inspections", "agent_services", "attorney_services", "survey", "settlement_services", "other_settlement_costs",
] as const);
export const taxCostCategoryKeys = Object.freeze(["transfer_taxes", "recordation_taxes", "excise_taxes"] as const);
export const costCategoryKeys = Object.freeze([...nonTaxCostCategoryKeys, ...taxCostCategoryKeys] as const);
export type NonTaxCostCategoryKey = typeof nonTaxCostCategoryKeys[number];
export type TaxCostCategoryKey = typeof taxCostCategoryKeys[number];
export type CostCategoryKey = typeof costCategoryKeys[number];
