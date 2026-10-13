import {
  blankBrief,
  carpetValues,
  foundationValues,
  hoaValues,
  hvacValues,
  jurisdictionValues,
  listingStatusValues,
  neighborValues,
  propertyTypeValues,
  roadValues,
  stateCodes,
  typesExceptManufactured,
  type BuyerBrief,
  type ListingStatusName,
  type PropertyTypeName,
  type StateCode,
  type TraitFacts,
} from "./model";

const maxMoney = 10_000_000_000;

const booleanKeys = [
  "requireForcedAir",
  "foundationCrawlOrBasement",
  "neighborsNoneOrMinimal",
  "hoaNone",
  "noSubdivision",
  "outsideCity",
  "carpetNoneOrMinimal",
  "quietRoad",
  "bonusOutbuilding",
  "bonusFenced",
  "bonusFinishedBasement",
  "bonusAppliances",
] as const satisfies readonly (keyof BuyerBrief)[];

const numberKeys = [
  "minAcres",
  "maxAcres",
  "minSqft",
  "maxSqft",
  "minBeds",
  "maxBeds",
  "minBaths",
  "maxBaths",
  "minParkingSpaces",
  "maxParkingSpaces",
  "minStories",
  "maxStories",
  "minGarageStalls",
  "maxGarageStalls",
  "minPriceCents",
  "maxPriceCents",
  "minPricePerSqftCents",
  "maxPricePerSqftCents",
  "minYearBuilt",
  "maxYearBuilt",
  "minDaysOnMarket",
  "maxDaysOnMarket",
  "maxHoaMonthlyCents",
  "maxTaxAnnualCents",
] as const;

function halfStep(value: number) {
  return value >= 0 && value <= 99 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

function integerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function numberOk(key: (typeof numberKeys)[number], value: number) {
  if (key === "minAcres" || key === "maxAcres") return value > 0 && value <= 100_000;
  if (key === "minSqft" || key === "maxSqft") return integerIn(value, 1, 1_000_000);
  if (key === "minBeds" || key === "maxBeds") return integerIn(value, 0, 99);
  if (key === "minBaths" || key === "maxBaths") return halfStep(value);
  if (key === "minParkingSpaces") return value > 0 && halfStep(value);
  if (key === "maxParkingSpaces") return halfStep(value);
  if (key === "minStories" || key === "maxStories") return integerIn(value, 1, 50);
  if (key === "minGarageStalls" || key === "maxGarageStalls") return integerIn(value, 0, 30);
  if (key === "minPricePerSqftCents" || key === "maxPricePerSqftCents") return integerIn(value, 1, maxMoney);
  if (key === "minYearBuilt" || key === "maxYearBuilt") return integerIn(value, 1700, 2100);
  if (key === "minDaysOnMarket") return integerIn(value, 1, 100_000);
  if (key === "maxDaysOnMarket") return integerIn(value, 0, 100_000);
  if (key === "maxHoaMonthlyCents" || key === "maxTaxAnnualCents") return integerIn(value, 0, maxMoney);
  return integerIn(value, 1, maxMoney);
}

const maxCities = 20;
const maxZips = 40;

export function cityKey(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function cleanCity(value: string): string | null {
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length < 2 || text.length > 80) return null;
  if (!/\p{L}/u.test(text)) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}.'’ -]*[\p{L}\p{N}]$/u.test(text)) return null;
  return text;
}

function cleanState(value: string): StateCode | null {
  const text = value.trim().toUpperCase();
  return stateCodes.includes(text as StateCode) ? (text as StateCode) : null;
}

function cleanZip(value: string): string | null {
  return value.trim().match(/^(\d{5})(?:-\d{4})?$/)?.[1] ?? null;
}

function readStringList<T extends string>(
  source: Record<string, unknown>,
  key: string,
  max: number,
  clean: (value: string) => T | null,
): { ok: true; values: T[] | null } | { ok: false } {
  if (!Object.prototype.hasOwnProperty.call(source, key)) return { ok: true, values: null };
  const value = source[key];
  if (value == null) return { ok: true, values: null };
  if (!Array.isArray(value) || value.length > max) return { ok: false };
  const seen = new Set<string>();
  const values: T[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { ok: false };
    const cleaned = clean(item);
    if (!cleaned) return { ok: false };
    const id = cleaned.toLocaleLowerCase("en-US");
    if (seen.has(id)) continue;
    seen.add(id);
    values.push(cleaned);
  }
  return { ok: true, values: values.length ? values : null };
}

function readAllow<T extends string>(
  source: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): { ok: true; present: boolean; values: T[] } | { ok: false } {
  if (!Object.prototype.hasOwnProperty.call(source, key)) return { ok: true, present: false, values: [] };
  const value = source[key];
  if (value == null) return { ok: true, present: true, values: [] };
  if (!Array.isArray(value)) return { ok: false };
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !allowed.includes(item as T)) return { ok: false };
    seen.add(item);
  }
  return { ok: true, present: true, values: allowed.filter((item) => seen.has(item)) };
}

export function parseBrief(input: unknown): { ok: true; brief: BuyerBrief } | { ok: false } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false };
  const source = input as Record<string, unknown>;
  if (
    Object.prototype.hasOwnProperty.call(source, "excludeManufactured") &&
    typeof source.excludeManufactured !== "boolean"
  ) {
    return { ok: false };
  }
  const types = readAllow<PropertyTypeName>(source, "allowedPropertyTypes", propertyTypeValues);
  const statuses = readAllow<ListingStatusName>(source, "allowedStatuses", listingStatusValues);
  const cities = readStringList(source, "allowedCities", maxCities, cleanCity);
  const states = readStringList(source, "allowedStates", stateCodes.length, cleanState);
  const zips = readStringList(source, "allowedZips", maxZips, cleanZip);
  if (!types.ok || !statuses.ok || !cities.ok || !states.ok || !zips.ok) return { ok: false };
  const brief: BuyerBrief = { ...blankBrief };
  if (types.present) brief.allowedPropertyTypes = types.values.length ? types.values : null;
  else if (source.excludeManufactured === true) brief.allowedPropertyTypes = [...typesExceptManufactured];
  brief.allowedStatuses = statuses.present && statuses.values.length ? statuses.values : null;
  brief.allowedCities = cities.values;
  brief.allowedStates = states.values;
  brief.allowedZips = zips.values;
  for (const key of booleanKeys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    if (typeof source[key] !== "boolean") return { ok: false };
    brief[key] = source[key];
  }
  for (const key of numberKeys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = source[key];
    if (value == null) {
      brief[key] = null;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || !numberOk(key, value)) return { ok: false };
    brief[key] = value;
  }
  return { ok: true, brief };
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null | undefined {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) return undefined;
  return value as T;
}

function booleanOrNull(value: unknown): boolean | null | undefined {
  if (value == null || value === "") return null;
  if (typeof value !== "boolean") return undefined;
  return value;
}

export function normalizeTraits(input: unknown): { ok: true; traits: TraitFacts } | { ok: false } {
  if (input == null) return { ok: true, traits: {} };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false };
  const source = input as Record<string, unknown>;
  const traits: TraitFacts = {};
  const hvac = oneOf(source.hvac, hvacValues);
  const foundation = oneOf(source.foundation, foundationValues);
  const neighbors = oneOf(source.neighbors, neighborValues);
  const hoa = oneOf(source.hoa, hoaValues);
  const jurisdiction = oneOf(source.jurisdiction, jurisdictionValues);
  const carpet = oneOf(source.carpet, carpetValues);
  const road = oneOf(source.road, roadValues);
  if (
    hvac === undefined ||
    foundation === undefined ||
    neighbors === undefined ||
    hoa === undefined ||
    jurisdiction === undefined ||
    carpet === undefined ||
    road === undefined
  ) {
    return { ok: false };
  }
  if (hvac) traits.hvac = hvac;
  if (foundation) traits.foundation = foundation;
  if (neighbors) traits.neighbors = neighbors;
  if (hoa) traits.hoa = hoa;
  if (jurisdiction) traits.jurisdiction = jurisdiction;
  if (carpet) traits.carpet = carpet;
  if (road) traits.road = road;
  if (Object.prototype.hasOwnProperty.call(source, "garageStalls") && source.garageStalls != null && source.garageStalls !== "") {
    if (typeof source.garageStalls !== "number" || !integerIn(source.garageStalls, 0, 30)) return { ok: false };
    traits.garageStalls = source.garageStalls;
  }
  if (Object.prototype.hasOwnProperty.call(source, "stories") && source.stories != null && source.stories !== "") {
    if (typeof source.stories !== "number" || !integerIn(source.stories, 1, 50)) return { ok: false };
    traits.stories = source.stories;
  }
  const flags = ["subdivision", "outbuilding", "fenced", "finishedBasement", "appliances"] as const;
  for (const key of flags) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = booleanOrNull(source[key]);
    if (value === undefined) return { ok: false };
    if (value != null) traits[key] = value;
  }
  return { ok: true, traits };
}

export function storedTraits(value: unknown): TraitFacts {
  const parsed = normalizeTraits(value);
  return parsed.ok ? parsed.traits : {};
}
