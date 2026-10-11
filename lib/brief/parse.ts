import {
  blankBrief,
  carpetValues,
  foundationValues,
  hoaValues,
  hvacValues,
  jurisdictionValues,
  neighborValues,
  roadValues,
  type BuyerBrief,
  type TraitFacts,
} from "./model";

const maxMoney = 10_000_000_000;

const booleanKeys = [
  "excludeManufactured",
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

const numberKeys = ["minAcres", "minSqft", "minBeds", "minBaths", "minGarageStalls", "maxPriceCents"] as const;

function halfStep(value: number) {
  return value >= 0 && value <= 99 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

function integerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function numberOk(key: (typeof numberKeys)[number], value: number) {
  if (key === "minAcres") return value > 0 && value <= 100_000;
  if (key === "minSqft") return integerIn(value, 1, 1_000_000);
  if (key === "minBeds") return integerIn(value, 0, 99);
  if (key === "minBaths") return halfStep(value);
  if (key === "minGarageStalls") return integerIn(value, 0, 30);
  return integerIn(value, 1, maxMoney);
}

export function parseBrief(input: unknown): { ok: true; brief: BuyerBrief } | { ok: false } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false };
  const source = input as Record<string, unknown>;
  const brief: BuyerBrief = { ...blankBrief };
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
