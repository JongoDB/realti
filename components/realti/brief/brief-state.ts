// The brief editor's state (docs/specs/ui-overhaul.md § Brief). The draft is the stored brief
// itself, so loading and saving never reshape it: every control reads and writes one field of
// BuyerBrief, and the server parses what comes back with the same parseBrief it always has.

import { briefCopy } from "@/lib/copy/brief";
import { acrePhrase, describeBrief } from "@/lib/brief/format";
import {
  blankBrief,
  listingStatusValues,
  propertyTypeValues,
  type BuyerBrief,
  type ListingStatusName,
  type PropertyTypeName,
} from "@/lib/brief/model";
import { parseBrief } from "@/lib/brief/parse";
import { formatMoney } from "@/lib/money";

export type BriefKey = keyof BuyerBrief;
export type NumberKey = { [K in BriefKey]: BuyerBrief[K] extends number | null ? K : never }[BriefKey];
export type FlagKey = { [K in BriefKey]: BuyerBrief[K] extends boolean ? K : never }[BriefKey];
export type ChoiceKey = "allowedPropertyTypes" | "allowedStatuses";
export type TagKey = "allowedCities" | "allowedStates" | "allowedZips";
export type RoomKey = "minBeds" | "minBaths" | "minGarageStalls";
export type RangeKey = "minPriceCents" | "maxPriceCents" | "minSqft" | "maxSqft" | "minAcres" | "maxAcres";

const briefKeys = Object.keys(blankBrief) as BriefKey[];

function copyBrief(brief: BuyerBrief): BuyerBrief {
  const next: Record<string, unknown> = {};
  for (const key of briefKeys) {
    const value = brief[key];
    next[key] = Array.isArray(value) ? [...value] : value;
  }
  return next as BuyerBrief;
}

export function draftFromBrief(brief: BuyerBrief): BuyerBrief {
  return copyBrief(brief);
}

function inOrder<T extends string>(values: readonly T[] | null, order: readonly T[]): T[] | null {
  const picked = new Set(values ?? []);
  const ordered = order.filter((value) => picked.has(value));
  return ordered.length ? ordered : null;
}

// What Save brief sends: the draft, with allow-lists in the model's order and empty lists as null,
// which is what parseBrief stores.
export function briefFromDraft(draft: BuyerBrief): BuyerBrief {
  const brief = copyBrief(draft);
  brief.allowedPropertyTypes = inOrder(draft.allowedPropertyTypes, propertyTypeValues);
  brief.allowedStatuses = inOrder(draft.allowedStatuses, listingStatusValues);
  if (!brief.allowedCities?.length) brief.allowedCities = null;
  if (!brief.allowedStates?.length) brief.allowedStates = null;
  if (!brief.allowedZips?.length) brief.allowedZips = null;
  return brief;
}

export function setField<K extends BriefKey>(draft: BuyerBrief, key: K, value: BuyerBrief[K]): BuyerBrief {
  return { ...draft, [key]: value };
}

// One per rule that differs, and one per chip or tag added or taken away.
export function countChanges(from: BuyerBrief, to: BuyerBrief): number {
  let count = 0;
  for (const key of briefKeys) {
    const before = from[key];
    const after = to[key];
    if (Array.isArray(before) || Array.isArray(after)) {
      const left = new Set<string>((before as string[] | null) ?? []);
      const right = new Set<string>((after as string[] | null) ?? []);
      for (const value of left) if (!right.has(value)) count += 1;
      for (const value of right) if (!left.has(value)) count += 1;
    } else if (before !== after) {
      count += 1;
    }
  }
  return count;
}

// Rooms: the segmented minimums. A stored value with no preset (6 beds, 2.5 baths, 0 stalls)
// gets its own choice, so opening the brief never changes it.
export const roomSteps: Record<RoomKey, readonly number[]> = {
  minBeds: [1, 2, 3, 4, 5],
  minBaths: [1, 1.5, 2, 3, 4],
  minGarageStalls: [1, 2, 3],
};

export function roomChoice(value: number | null) {
  return value == null ? "any" : String(value);
}

export function roomChoiceValue(choice: string): number | null {
  if (choice === "any") return null;
  const value = Number(choice);
  return Number.isFinite(value) ? value : null;
}

// `saved` keeps the saved brief's odd value on offer after picking another, so it can be picked back.
export function roomChoices(key: RoomKey, value: number | null, saved: number | null = null) {
  const steps = new Set(roomSteps[key]);
  if (value != null) steps.add(value);
  if (saved != null) steps.add(saved);
  return [
    { value: "any", label: briefCopy.rooms.any },
    ...[...steps]
      .sort((a, b) => a - b)
      .map((step) => ({ value: roomChoice(step), label: briefCopy.rooms.atLeast(step) })),
  ];
}

// Price and size: tiles that open a sheet of presets plus typed entry.
const priceSteps = [
  ...Array.from({ length: 10 }, (_, index) => (index + 1) * 100_000),
  ...Array.from({ length: 8 }, (_, index) => 1_250_000 + index * 250_000),
];

export const rangePresets = {
  // $100k steps to $1M, then $250k steps to $3M (spec § Brief), in cents.
  price: priceSteps.map((dollars) => dollars * 100),
  sqft: [1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000, 3500, 4000, 5000],
  acres: [0.25, 0.5, 0.75, 1, 2, 3, 5, 10, 20, 50],
} as const;

export function rangeKind(key: RangeKey): keyof typeof rangePresets {
  if (key === "minPriceCents" || key === "maxPriceCents") return "price";
  if (key === "minSqft" || key === "maxSqft") return "sqft";
  return "acres";
}

export function rangeText(key: RangeKey, value: number | null) {
  if (value == null) return key.startsWith("min") ? briefCopy.noMin : briefCopy.noMax;
  const kind = rangeKind(key);
  if (kind === "price") return formatMoney(value);
  if (kind === "sqft") return briefCopy.sqft(value);
  return acrePhrase(value);
}

// Typed numbers. Money is typed in dollars and stored in cents.
type NumberUnit = "money" | "grouped" | "whole" | "decimal";

const numberUnits: Record<NumberKey, NumberUnit> = {
  minPriceCents: "money",
  maxPriceCents: "money",
  minPricePerSqftCents: "money",
  maxPricePerSqftCents: "money",
  maxHoaMonthlyCents: "money",
  maxTaxAnnualCents: "money",
  minSqft: "grouped",
  maxSqft: "grouped",
  minAcres: "decimal",
  maxAcres: "decimal",
  minBaths: "decimal",
  maxBaths: "decimal",
  minParkingSpaces: "decimal",
  maxParkingSpaces: "decimal",
  minBeds: "whole",
  maxBeds: "whole",
  minGarageStalls: "whole",
  maxGarageStalls: "whole",
  minStories: "whole",
  maxStories: "whole",
  minYearBuilt: "whole",
  maxYearBuilt: "whole",
  minDaysOnMarket: "whole",
  maxDaysOnMarket: "whole",
};

export function isMoney(key: NumberKey) {
  return numberUnits[key] === "money";
}

export function numberInputMode(key: NumberKey): "decimal" | "numeric" {
  const unit = numberUnits[key];
  return unit === "money" || unit === "decimal" ? "decimal" : "numeric";
}

function dollarsToCents(text: string): number | null {
  const match = text.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

// The brief's own rules decide what a field can hold: parseBrief checks a one-field brief.
export function readNumber(key: NumberKey, text: string): { ok: true; value: number | null } | { ok: false } {
  const raw = text.replace(/[\s,$]/g, "");
  if (!raw) return { ok: true, value: null };
  const value = isMoney(key) ? dollarsToCents(raw) : /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : null;
  if (value == null || !Number.isFinite(value)) return { ok: false };
  return parseBrief({ [key]: value }).ok ? { ok: true, value } : { ok: false };
}

function group(whole: string) {
  return whole.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// The text a field shows for a stored value.
export function numberText(key: NumberKey, value: number | null) {
  if (value == null) return "";
  const unit = numberUnits[key];
  if (unit === "money") {
    const dollars = group(String(Math.trunc(value / 100)));
    const cents = value % 100;
    return cents ? `${dollars}.${String(cents).padStart(2, "0")}` : dollars;
  }
  if (unit === "grouped") return group(String(value));
  return String(value);
}

// The mask applied as someone types: digits only, a decimal point where the field takes one,
// and thousands grouped in dollar amounts and square feet.
export function maskNumberText(key: NumberKey, text: string) {
  const unit = numberUnits[key];
  if (unit === "whole") return text.replace(/\D/g, "");
  const [whole = "", ...rest] = text.replace(/[^\d.]/g, "").split(".");
  if (unit === "grouped") return group(whole + rest.join(""));
  const fraction = rest.length ? `.${rest.join("").slice(0, unit === "money" ? 2 : undefined)}` : "";
  return unit === "money" ? `${group(whole)}${fraction}` : `${whole}${fraction}`;
}

// Home type and listing status: allow-lists, where none checked means any.
export function toggleChoice(draft: BuyerBrief, key: ChoiceKey, value: PropertyTypeName | ListingStatusName): BuyerBrief {
  const picked = new Set<string>(draft[key] ?? []);
  if (picked.has(value)) picked.delete(value);
  else picked.add(value);
  if (key === "allowedPropertyTypes") {
    return { ...draft, allowedPropertyTypes: inOrder([...picked] as PropertyTypeName[], propertyTypeValues) };
  }
  return { ...draft, allowedStatuses: inOrder([...picked] as ListingStatusName[], listingStatusValues) };
}

// Where: cities split on commas; states and ZIP codes on commas or spaces (docs/specs/buyer-brief.md).
const tagSplit: Record<TagKey, RegExp> = {
  allowedCities: /,/,
  allowedStates: /[,\s]+/,
  allowedZips: /[,\s]+/,
};

export type TagError = "invalid" | "full";

function tagsOf(draft: BuyerBrief, key: TagKey): string[] {
  return [...((draft[key] as string[] | null) ?? [])];
}

function withTags(draft: BuyerBrief, key: TagKey, values: string[]): BuyerBrief {
  return { ...draft, [key]: values.length ? values : null };
}

// Adds what was typed, cleaned the way parseBrief stores it (ZIP+4 keeps its first five digits,
// states are upper case). Repeats are skipped. Whatever can't be added comes back as `rest`.
export function addTags(
  draft: BuyerBrief,
  key: TagKey,
  text: string,
): { draft: BuyerBrief; rest: string; error: TagError | null } {
  const parts = text
    .split(tagSplit[key])
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const values = tagsOf(draft, key);
  const rejected: string[] = [];
  let error: TagError | null = null;
  for (const part of parts) {
    const parsed = parseBrief({ [key]: [part] });
    const cleaned = parsed.ok ? (parsed.brief[key] as string[] | null)?.[0] : undefined;
    if (!cleaned) {
      rejected.push(part);
      error ??= "invalid";
      continue;
    }
    const id = cleaned.toLocaleLowerCase("en-US");
    if (values.some((value) => value.toLocaleLowerCase("en-US") === id)) continue;
    if (!parseBrief({ [key]: [...values, cleaned] }).ok) {
      rejected.push(part);
      error ??= "full";
      continue;
    }
    values.push(cleaned);
  }
  return { draft: withTags(draft, key, values), rest: rejected.join(", "), error };
}

export function removeTag(draft: BuyerBrief, key: TagKey, value: string): BuyerBrief {
  return withTags(
    draft,
    key,
    tagsOf(draft, key).filter((item) => item !== value),
  );
}

// More rules: the numbers the cards above don't show.
export const moreRuleKeys = [
  "maxBeds",
  "maxBaths",
  "maxGarageStalls",
  "minParkingSpaces",
  "maxParkingSpaces",
  "minStories",
  "maxStories",
  "minPricePerSqftCents",
  "maxPricePerSqftCents",
  "minYearBuilt",
  "maxYearBuilt",
  "minDaysOnMarket",
  "maxDaysOnMarket",
  "maxHoaMonthlyCents",
  "maxTaxAnnualCents",
] as const satisfies readonly NumberKey[];

export function moreRulesSet(brief: BuyerBrief) {
  return moreRuleKeys.filter((key) => brief[key] != null).length;
}

export const mustHaveKeys = Object.keys(briefCopy.mustHave.flags) as (keyof typeof briefCopy.mustHave.flags)[];
export const niceToHaveKeys = Object.keys(briefCopy.niceToHave.flags) as (keyof typeof briefCopy.niceToHave.flags)[];

// The read-only view: each card's rules as describeBrief words them, so they read the same as the
// fit rows on a home.
function only(brief: BuyerBrief, keys: readonly NumberKey[]) {
  const picked: BuyerBrief = { ...blankBrief };
  for (const key of keys) picked[key] = brief[key];
  return describeBrief(picked);
}

export function briefSentences(brief: BuyerBrief) {
  const described = describeBrief(brief);
  const more = only(brief, moreRuleKeys);
  return {
    price: only(brief, ["minPriceCents", "maxPriceCents"]).size,
    rooms: only(brief, ["minBeds", "minBaths", "minGarageStalls"]).size,
    size: only(brief, ["minSqft", "maxSqft", "minAcres", "maxAcres"]).size,
    homeType: described.homeType ? [described.homeType] : [],
    status: described.status ? [described.status] : [],
    where: described.place,
    mustHave: described.traits,
    niceToHave: described.bonus,
    moreRules: [...more.size, ...more.listing],
  };
}
