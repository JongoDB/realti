import { askRoleLabel, conditionSchema, eventSchema, nationalFacts, validateConditionFacts, validateFacts, type Condition, type Facts, type Scope, type StatePack } from "./model";

export type Truth = true | false | "unknown";
export type ConditionResult = { value: Truth; missing: string[]; questions: string[] };
export function missingQuestion(pack: Pick<StatePack, "facts">, key: string): string {
  const definition = pack.facts.find(fact => fact.key === key) ?? nationalFacts[key];
  return `Not on file: confirm ${definition?.label ?? key} with your ${askRoleLabel(definition?.askRole ?? "title")}.`;
}
export function factValue(facts: Facts, key: string): unknown {
  const value = facts[key]?.value;
  return value == null || (key.startsWith("taxAttestations.") && value === "unknown") ? undefined : value;
}
export function compareEvents(a: unknown, b: unknown): -1 | 0 | 1 | "unknown" {
  if (!a || !b) return "unknown";
  const left = eventSchema.parse(a), right = eventSchema.parse(b);
  if ((left.at === null) !== (right.at === null)) return "unknown";
  const l = left.at ? Date.parse(left.at) : left.on;
  const r = right.at ? Date.parse(right.at) : right.on;
  return l < r ? -1 : l > r ? 1 : 0;
}
export function evaluateCondition(pack: Pick<StatePack, "facts">, raw: Condition, facts: Facts): ConditionResult {
  const condition = conditionSchema.parse(raw);
  const errors = validateConditionFacts(condition, pack);
  if (errors.length) throw new Error(errors.join("; "));
  validateFacts(pack, facts);
  function evaluate(node: Condition): Pick<ConditionResult, "value" | "missing"> {
    if ("all" in node || "any" in node) {
      const all = "all" in node;
      const children = ("all" in node ? node.all : node.any).map(evaluate);
      const decisive = children.some(child => child.value === !all);
      if (decisive) return { value: !all, missing: [] };
      const missing = [...new Set(children.flatMap(child => child.missing))];
      return { value: children.some(child => child.value === "unknown") ? "unknown" : all, missing };
    }
    if ("not" in node) {
      const child = evaluate(node.not);
      return { ...child, value: child.value === "unknown" ? "unknown" : !child.value };
    }
    if ("before" in node || "after" in node) {
      const before = "before" in node;
      const [a, b] = "before" in node ? node.before : node.after;
      const order = compareEvents(factValue(facts, a), factValue(facts, b));
      return order === "unknown" ? { value: "unknown", missing: [a, b].filter(key => !factValue(facts, key)).length ? [a, b].filter(key => !factValue(facts, key)) : [a, b] } : { value: order === (before ? -1 : 1), missing: [] };
    }
    const [operator, [key, expected]] = Object.entries(node)[0] as [string, [string, unknown]];
    const value = factValue(facts, key);
    if (value === undefined) return { value: "unknown", missing: [key] };
    const result = operator === "eq" ? value === expected : operator === "in" ? (expected as unknown[]).includes(value) : operator === "gte" ? (value as number) >= (expected as number) : (value as number) <= (expected as number);
    return { value: result, missing: [] };
  }
  const result = evaluate(condition);
  return { ...result, questions: result.missing.map(key => missingQuestion(pack, key)) };
}
// Supplied only from the current address-aware Census DTO. A failed/absent
// place lookup never becomes a claim of non-membership.
export function knownNoPlace(facts: Facts): boolean {
  return facts["home.placeStatus"]?.provenance === "census" && factValue(facts, "home.placeStatus") === "not_in_place";
}
export function evaluateScope(scope: Scope, facts: Facts): { value: Truth; missing: string[] } {
  const missing: string[] = [];
  // Check all known fields before producing questions for unknown ones.
  for (const [key, expected] of Object.entries(scope)) {
    if (key === "placeGeoid" && knownNoPlace(facts)) return { value: false, missing: [] };
    const value = factValue(facts, `home.${key}`);
    if (value === undefined) missing.push(`home.${key}`);
    else if (value !== expected) return { value: false, missing: [] };
  }
  return { value: missing.length ? "unknown" : true, missing };
}
