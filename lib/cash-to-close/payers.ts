import "server-only";
// Internal calculation for already-authorized server input; no user path calls this module until RLT-48 PR2.
import { nonTaxCostCategoryKeys, type NonTaxCostCategoryKey } from "./categories";
import type { GuidanceInput } from "./model";
import { costPayerMapSchema, validateCostPayerReferences } from "../cost-payers/model";
import { mergeStatePacks } from "../state-rules/evaluate";
import type { Rule } from "../state-rules/model";

export const customaryPayerGap = "Customary payer: Not on file · Ask your title company";
export type CustomaryPayerRule = {
  ruleId: string; version: number; statement: string; citations: Rule["citations"];
  effectiveFrom: string | null; effectiveTo: string | null; verifiedAt: string | null;
  status: Rule["status"]; authorityKind: "custom";
};
export type CustomaryPayers = Record<NonTaxCostCategoryKey, { rules: CustomaryPayerRule[]; gap: string | null }>;
export function resolveCustomaryPayers(guidance: GuidanceInput): CustomaryPayers {
  const result = Object.fromEntries(nonTaxCostCategoryKeys.map(category => [category, { rules: [] as CustomaryPayerRule[], gap: customaryPayerGap as string | null }])) as CustomaryPayers;
  if (!guidance.monetaryGuidanceAllowed || !guidance.evaluation || !guidance.payerMap) return result;
  const parsed = costPayerMapSchema.safeParse(guidance.payerMap);
  if (!parsed.success) return result;
  const pack = mergeStatePacks(guidance.packs).states.get(parsed.data.state);
  if (!pack) return result;
  try { validateCostPayerReferences(parsed.data, pack); } catch { return result; }
  for (const category of nonTaxCostCategoryKeys) {
    const ids = new Set(parsed.data.rulesByCategory[category]);
    const matched = guidance.evaluation.proposals.filter(({ rule }) => ids.has(rule.ruleId) && rule.scope.state === parsed.data.state
      && rule.authorityKind === "custom" && rule.effect.kind === "task" && rule.phase === "closing"
      && rule.status !== "needs-re-check" && rule.status !== "retired");
    const rules = [...new Map(matched.map(({ rule }) => [`${rule.ruleId}:${rule.version}`, { ruleId: rule.ruleId, version: rule.version,
      statement: rule.statement, citations: structuredClone(rule.citations), effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo, verifiedAt: rule.lastVerifiedAt, status: rule.status, authorityKind: "custom" as const }])).values()];
    if (rules.length) result[category] = { rules, gap: null };
  }
  return result;
}
