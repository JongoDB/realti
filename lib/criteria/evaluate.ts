import type { Criterion, CriterionValue, FieldKey, HomeFacts } from "./fields";

export type MatchResult = "pass" | "fail" | "unknown";
export type OverallMatch = MatchResult | "unevaluated";

const numberFields = new Set<FieldKey>([
  "price",
  "beds",
  "baths",
  "sqft",
  "lot_sqft",
  "hoa_monthly",
  "tax_annual",
  "year_built",
  "days_on_market",
  "parking_spaces",
]);

const factKey: Record<FieldKey, keyof HomeFacts> = {
  price: "priceCents",
  beds: "beds",
  baths: "baths",
  sqft: "sqft",
  lot_sqft: "lotSqft",
  hoa_monthly: "hoaMonthlyCents",
  tax_annual: "taxAnnualCents",
  year_built: "yearBuilt",
  days_on_market: "daysOnMarket",
  property_type: "propertyType",
  status: "status",
  city: "city",
  state: "state",
  zip: "zip",
  parking_spaces: "parkingSpaces",
  garage: "garage",
};

function present(field: FieldKey, home: HomeFacts): number | string | boolean | null {
  const raw = home[factKey[field]];
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "boolean") return field === "garage" ? raw : null;
  if (typeof raw !== "string") return null;
  if (numberFields.has(field)) return null;
  if (raw.trim() === "") return null;
  if (field === "status" && raw === "unsure") return null;
  return raw;
}

function same(field: FieldKey, homeValue: number | string | boolean, expected: number | string | boolean) {
  if (typeof homeValue === "number" && typeof expected === "number") return homeValue === expected;
  if (field === "city" && typeof homeValue === "string" && typeof expected === "string") {
    return homeValue.trim().toLocaleLowerCase("en-US") === expected.trim().toLocaleLowerCase("en-US");
  }
  return homeValue === expected;
}

function predicate(field: FieldKey, operator: Criterion["operator"], stored: CriterionValue, value: number | string | boolean) {
  if (operator === "between") {
    if (!("min" in stored) || typeof value !== "number") return null;
    return stored.min <= value && value <= stored.max;
  }
  if (operator === "in" || operator === "not_in") {
    if (!("values" in stored)) return null;
    const found = stored.values.some((item) => same(field, value, item));
    return operator === "in" ? found : !found;
  }
  if (!("value" in stored)) return null;
  if (operator === "eq") return same(field, value, stored.value);
  if (typeof value !== "number" || typeof stored.value !== "number") return null;
  if (operator === "gte") return value >= stored.value;
  if (operator === "lte") return value <= stored.value;
  return null;
}

export function evaluateCriterion(criterion: Criterion, home: HomeFacts): MatchResult {
  const value = present(criterion.field, home);
  if (value == null) return "unknown";
  const matched = predicate(criterion.field, criterion.operator, criterion.value, value);
  if (matched == null) return "unknown";
  if (criterion.polarity === "must_have") return matched ? "pass" : "fail";
  return matched ? "fail" : "pass";
}

export function evaluateHome(criteria: Criterion[], home: HomeFacts): OverallMatch {
  if (criteria.length === 0) return "unevaluated";
  let unknown = false;
  for (const criterion of criteria) {
    const result = evaluateCriterion(criterion, home);
    if (result === "fail") return "fail";
    if (result === "unknown") unknown = true;
  }
  return unknown ? "unknown" : "pass";
}
