export const fieldKeys = [
  "price",
  "beds",
  "baths",
  "sqft",
  "lot_sqft",
  "hoa_monthly",
  "tax_annual",
  "year_built",
  "days_on_market",
  "property_type",
  "status",
  "city",
  "state",
  "zip",
  "parking_spaces",
  "garage",
] as const;

export type FieldKey = (typeof fieldKeys)[number];
export type Polarity = "must_have" | "must_not";
export type Operator = "eq" | "gte" | "lte" | "between" | "in" | "not_in";

export type CriterionValue =
  | { value: number }
  | { value: string }
  | { value: boolean }
  | { min: number; max: number }
  | { values: string[] };

export type Criterion = {
  id: string;
  searchId: string;
  polarity: Polarity;
  field: FieldKey;
  operator: Operator;
  value: CriterionValue;
  position: number;
};

export type HomeFacts = {
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  priceCents?: number | null;
  beds?: number | null;
  baths?: number | null;
  sqft?: number | null;
  lotSqft?: number | null;
  hoaMonthlyCents?: number | null;
  taxAnnualCents?: number | null;
  yearBuilt?: number | null;
  daysOnMarket?: number | null;
  propertyType?: string | null;
  status?: string | null;
  parkingSpaces?: number | null;
  garage?: boolean | null;
  summary?: string | null;
};

export type CriterionInput = {
  polarity: string;
  field: string;
  operator: string;
  value: unknown;
};

const operatorsByField: Record<FieldKey, readonly Operator[]> = {
  price: ["gte", "lte", "between"],
  beds: ["eq", "gte", "lte"],
  baths: ["eq", "gte", "lte"],
  sqft: ["gte", "lte", "between"],
  lot_sqft: ["gte", "lte", "between"],
  hoa_monthly: ["eq", "gte", "lte"],
  tax_annual: ["gte", "lte", "between"],
  year_built: ["gte", "lte", "between"],
  days_on_market: ["gte", "lte"],
  property_type: ["eq", "in", "not_in"],
  status: ["eq", "in"],
  city: ["eq", "in"],
  state: ["eq", "in"],
  zip: ["eq", "in"],
  parking_spaces: ["eq", "gte"],
  garage: ["eq"],
};

const moneyFields = new Set<FieldKey>(["price", "hoa_monthly", "tax_annual"]);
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

const propertyTypes = new Set([
  "single_family",
  "condo",
  "townhouse",
  "multi_family",
  "manufactured",
  "land",
  "other",
]);
const statuses = new Set(["active", "pending", "contingent", "sold", "off_market", "unsure"]);
const states = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

const maxMoney = 10_000_000_000;

export function isFieldKey(value: string): value is FieldKey {
  return (fieldKeys as readonly string[]).includes(value);
}

export function valueKind(field: string): "money" | "number" | "boolean" | "text" | null {
  if (!isFieldKey(field)) return null;
  if (field === "garage") return "boolean";
  if (moneyFields.has(field)) return "money";
  if (numberFields.has(field)) return "number";
  return "text";
}

function integerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function halfStep(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 99 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

function numberOk(field: FieldKey, value: number) {
  if (field === "price") return integerIn(value, 1, maxMoney);
  if (field === "hoa_monthly" || field === "tax_annual") return integerIn(value, 0, maxMoney);
  if (field === "beds") return integerIn(value, 0, 99);
  if (field === "baths" || field === "parking_spaces") return halfStep(value);
  if (field === "sqft" || field === "lot_sqft") return integerIn(value, 1, 1_000_000);
  if (field === "year_built") return integerIn(value, 1700, 2100);
  if (field === "days_on_market") return integerIn(value, 0, 100000);
  return false;
}

function stringOk(field: FieldKey, raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (field === "property_type") return propertyTypes.has(text) ? text : null;
  if (field === "status") return statuses.has(text) ? text : null;
  if (field === "state") {
    const state = text.toUpperCase();
    return states.has(state) ? state : null;
  }
  if (field === "city") return text;
  if (field === "zip") return /^\d{5}(-\d{4})?$/.test(text) ? text : null;
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function normalizeValue(field: FieldKey, operator: Operator, raw: unknown): CriterionValue | null {
  const body = record(raw);
  if (!body) return null;
  if (operator === "between") {
    if (typeof body.min !== "number" || typeof body.max !== "number") return null;
    if (!numberOk(field, body.min) || !numberOk(field, body.max) || body.min > body.max) return null;
    return { min: body.min, max: body.max };
  }
  if (operator === "in" || operator === "not_in") {
    if (!Array.isArray(body.values) || body.values.length < 1 || body.values.length > 20) return null;
    const values: string[] = [];
    for (const item of body.values) {
      if (typeof item !== "string") return null;
      const normalized = stringOk(field, item);
      if (normalized == null) return null;
      values.push(normalized);
    }
    return { values };
  }
  if (field === "garage") {
    if (typeof body.value !== "boolean") return null;
    return { value: body.value };
  }
  if (numberFields.has(field)) {
    if (typeof body.value !== "number" || !numberOk(field, body.value)) return null;
    return { value: body.value };
  }
  if (typeof body.value !== "string") return null;
  const normalized = stringOk(field, body.value);
  if (normalized == null) return null;
  return { value: normalized };
}

export function parseCriterion(
  input: CriterionInput,
): { ok: true; polarity: Polarity; field: FieldKey; operator: Operator; value: CriterionValue } | { ok: false } {
  if (input.polarity !== "must_have" && input.polarity !== "must_not") return { ok: false };
  if (!isFieldKey(input.field)) return { ok: false };
  if (!(operatorsByField[input.field] as readonly string[]).includes(input.operator)) return { ok: false };
  const operator = input.operator as Operator;
  const value = normalizeValue(input.field, operator, input.value);
  if (!value) return { ok: false };
  return { ok: true, polarity: input.polarity, field: input.field, operator, value };
}
