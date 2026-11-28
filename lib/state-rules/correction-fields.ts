// Pure catalog shared by the correction intake and its form (docs/specs/state-rules.md § Owner
// review and Suggest a correction, RLT-40). No server imports.
// Copies of model.ts roles/topics, which this client-safe module cannot import (model.ts uses
// node:crypto). tests/state-rules/corrections.test.ts keeps them equal.
export const correctionRoles = ["agent", "attorney", "title", "lender", "inspector", "insurance"] as const;
export const correctionTopics = ["attorney_review", "option_due_diligence", "funding", "disclosure", "sale_prices", "property_regime", "buyer_agreement", "taxes", "periods"] as const;

export const correctionCategories = ["wording", "applicability", "deadline", "tax_or_fee", "source_or_status"] as const;

const enums = {
  phase: ["pre_offer", "under_contract", "closing", "post_close"],
  askRole: correctionRoles,
  topic: correctionTopics,
  authorityKind: ["law", "regulation", "public_form", "custom", "explanation"],
  status: ["AI-drafted", "Confirmed", "needs-re-check", "retired"],
} as const satisfies Record<string, readonly string[]>;

// The rule schema's fields (lib/state-rules/model.ts ruleSchema) and the value each may carry.
// "none" fields flag the existing content for owner review; the owner authors any new wording.
export const correctionFields = {
  statement: "none", reason: "none", appliesWhen: "none", scope: "none", citations: "none", effectiveDateBasis: "none",
  effectiveFrom: "date", effectiveTo: "date", effect: "number",
  phase: "enum", askRole: "enum", topic: "enum", authorityKind: "enum", status: "enum",
} as const;
export type CorrectionField = keyof typeof correctionFields;
export const correctionEnums: Readonly<Partial<Record<CorrectionField, readonly string[]>>> = enums;

