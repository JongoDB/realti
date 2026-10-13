import type { Criterion, CriterionValue, FieldKey } from "./fields";

const phrases: Record<FieldKey, string> = {
  price: "price",
  beds: "beds",
  baths: "baths",
  sqft: "sqft",
  lot_sqft: "lot",
  hoa_monthly: "HOA",
  tax_annual: "taxes",
  year_built: "year built",
  days_on_market: "days on market",
  property_type: "property type",
  status: "status",
  city: "city",
  state: "state",
  zip: "ZIP",
  parking_spaces: "parking spaces",
  garage: "garage",
};

const propertyWords: Record<string, string> = {
  single_family: "Single family",
  condo: "Condo",
  townhouse: "Townhouse",
  multi_family: "Multi-family",
  manufactured: "Manufactured",
  land: "Land",
  other: "Other",
};

const statusWords: Record<string, string> = {
  active: "For sale",
  pending: "Pending",
  contingent: "Contingent",
  sold: "Sold",
  off_market: "Off market",
  unsure: "Not sure",
};

const operatorPhrases: Record<string, string> = {
  eq: "is",
  gte: "at least",
  lte: "at most",
  between: "between",
  in: "is one of",
  not_in: "is not",
};

export function fieldPhrase(field: string) {
  if (Object.prototype.hasOwnProperty.call(phrases, field)) return phrases[field as FieldKey];
  return field;
}

export function propertyPhrase(value: string) {
  return propertyWords[value] ?? value;
}

export function statusPhrase(value: string) {
  return statusWords[value] ?? value;
}

export function operatorPhrase(operator: string) {
  return operatorPhrases[operator] ?? operator;
}

function money(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.trunc(abs / 100);
  const fraction = abs % 100;
  const grouped = dollars.toLocaleString("en-US");
  if (fraction === 0) return `${sign}$${grouped}`;
  return `${sign}$${grouped}.${String(fraction).padStart(2, "0")}`;
}

function grouped(value: number) {
  return Math.trunc(value).toLocaleString("en-US");
}

function count(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function numberText(field: FieldKey, value: number) {
  if (field === "price" || field === "hoa_monthly" || field === "tax_annual") return money(value);
  if (field === "sqft" || field === "lot_sqft") return grouped(value);
  if (field === "baths" || field === "parking_spaces") return count(value);
  return String(value);
}

function suffix(field: FieldKey) {
  if (field === "hoa_monthly") return "/mo";
  if (field === "tax_annual") return "/yr";
  if (field === "lot_sqft") return " sqft";
  return "";
}

function word(field: FieldKey, text: string) {
  const trimmed = text.trim();
  if (field === "property_type") return propertyWords[trimmed] ?? trimmed;
  if (field === "status") return statusWords[trimmed] ?? trimmed;
  return trimmed;
}

function join(words: string[]) {
  if (words.length <= 1) return words[0] ?? "";
  if (words.length === 2) return `${words[0]} or ${words[1]}`;
  return `${words.slice(0, -1).join(", ")}, or ${words[words.length - 1]}`;
}

function scalarNumber(value: CriterionValue) {
  if ("value" in value && typeof value.value === "number") return value.value;
  return null;
}

function scalarText(value: CriterionValue) {
  if ("value" in value && typeof value.value === "string") return value.value;
  return null;
}

export function formatCriterion(criterion: Pick<Criterion, "polarity" | "field" | "operator" | "value">) {
  const prefix = criterion.polarity === "must_not" ? "Must not" : "Must have";
  if (criterion.field === "garage" && criterion.operator === "eq" && "value" in criterion.value) {
    const hasGarage = criterion.value.value === true;
    if (criterion.polarity === "must_have") return hasGarage ? "Must have: a garage" : "Must have: no garage";
    return hasGarage ? "Must not: a garage" : "Must not: no garage";
  }

  const name = phrases[criterion.field];
  let body = name;
  if (criterion.operator === "between" && "min" in criterion.value) {
    const { min, max } = criterion.value;
    if (criterion.field === "lot_sqft") body = `${name} is ${grouped(min)}\u2013${grouped(max)} sqft`;
    else if (criterion.field === "hoa_monthly" || criterion.field === "tax_annual") {
      body = `${name} is ${money(min)}\u2013${money(max)}${suffix(criterion.field)}`;
    } else body = `${name} is ${numberText(criterion.field, min)}\u2013${numberText(criterion.field, max)}`;
  } else if ((criterion.operator === "in" || criterion.operator === "not_in") && "values" in criterion.value) {
    const joined = join(criterion.value.values.map((item) => word(criterion.field, item)));
    body = criterion.operator === "in" ? `${name} is ${joined}` : `${name} is not ${joined}`;
  } else if (criterion.operator === "eq") {
    const text = scalarText(criterion.value);
    const numeric = scalarNumber(criterion.value);
    if (text != null) body = `${name} is ${word(criterion.field, text)}`;
    else if (numeric != null) body = `${name} = ${numberText(criterion.field, numeric)}${suffix(criterion.field)}`;
  } else {
    const numeric = scalarNumber(criterion.value);
    if (numeric != null) {
      const sign = criterion.operator === "gte" ? "\u2265" : "\u2264";
      body = `${name} ${sign} ${numberText(criterion.field, numeric)}${suffix(criterion.field)}`;
    }
  }
  return `${prefix}: ${body}`;
}
