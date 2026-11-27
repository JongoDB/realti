import { z } from "zod";
import { nonTaxCostCategoryKeys } from "../cash-to-close/categories";
import { scopeSchema, type StatePack } from "../state-rules/model";

const ruleIds = z.array(z.string().regex(/^[A-Za-z0-9._-]{1,200}$/)).max(256)
  .refine(ids => new Set(ids).size === ids.length, "Duplicate customary-payer rule ID");

export const costPayerMapSchema = z.strictObject({
  schemaVersion: z.literal(1),
  state: scopeSchema.shape.state,
  rulesByCategory: z.record(z.enum(nonTaxCostCategoryKeys), ruleIds),
});
export type CostPayerMap = z.infer<typeof costPayerMapSchema>;

export function parseCostPayerMapJson(text: string): CostPayerMap {
  if (Buffer.byteLength(text, "utf8") > 256 * 1024) throw new Error("Cost-payer map exceeds 256 KiB UTF-8");
  return costPayerMapSchema.parse(JSON.parse(text));
}

// Stable references validate every version; RULES still decides whether any
// version is current, checked, authorized and applicable to a household.
export function validateCostPayerReferences(map: CostPayerMap, pack: StatePack): CostPayerMap {
  const parsed = costPayerMapSchema.parse(map);
  if (parsed.state !== pack.state) throw new Error("Cost-payer map and pack state differ");
  const rulesById = new Map<string, StatePack["rules"]>();
  for (const rule of pack.rules) {
    const versions = rulesById.get(rule.ruleId) ?? [];
    versions.push(rule);
    rulesById.set(rule.ruleId, versions);
  }
  for (const category of nonTaxCostCategoryKeys) {
    for (const id of parsed.rulesByCategory[category]) {
      const versions = rulesById.get(id);
      if (!versions?.length) throw new Error(`Unknown customary-payer rule ID: ${id}`);
      if (versions.some(rule => rule.scope.state !== parsed.state || rule.authorityKind !== "custom"
        || rule.effect.kind !== "task" || rule.phase !== "closing")) {
        throw new Error(`Customary-payer reference must be a same-state custom closing task: ${id}`);
      }
    }
  }
  return parsed;
}
