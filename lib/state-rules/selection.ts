import { evaluateScope, factValue } from "./conditions";
import type { Facts, Rule } from "./model";

type Selector = Pick<Rule, "scope" | "effectiveAt" | "effectiveFrom" | "version">;
// Shared by evaluation and intake's narrow projection. No status/check trust is
// inferred here: this chooses a version, not whether that version may operate.
export function selectRuleVersion<T extends Selector>(group: T[], facts: Facts, asOfDate: string): { reference: T; date: string | null; selected: T | null } | null {
  const reference = group.find(rule => evaluateScope(rule.scope, facts).value !== false);
  if (!reference) return null;
  const date = reference.effectiveAt === "as_of" ? asOfDate : (factValue(facts, reference.effectiveAt.eventKey) as { on: string } | undefined)?.on;
  if (!date) return { reference, date: null, selected: null };
  const selected = selectRuleVersionAtDate(group, date);
  return { reference, date, selected };
}

// Same version ordering for an explicit evidence-inventory date. No trust inferred.
export function selectRuleVersionAtDate<T extends Selector>(group: T[], date: string): T | null {
  const established = group.filter(rule => rule.effectiveFrom !== null && rule.effectiveFrom <= date).sort((a, b) => b.version - a.version);
  return established.at(0) ?? group.filter(rule => rule.effectiveFrom === null).sort((a, b) => b.version - a.version).at(0) ?? null;
}
