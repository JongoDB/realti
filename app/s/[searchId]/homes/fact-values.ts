// The Add home and Edit facts form values, as plain functions so server pages can build them too
// (fact-fields.tsx is a client module). Values are strings, as typed: "439,900", "2.5", "true".
import type { TraitFacts } from "@/lib/brief/model";
import type { ExtractedFacts } from "@/lib/listings/extract";

// Every field the save and update actions read (homes/actions.ts readFacts), by form name.
export const factNames = [
  "addressLine",
  "city",
  "state",
  "zip",
  "price",
  "hoa",
  "tax",
  "beds",
  "baths",
  "sqft",
  "stories",
  "lotSqft",
  "yearBuilt",
  "daysOnMarket",
  "propertyType",
  "status",
  "parkingSpaces",
  "garage",
  "summary",
  "hvac",
  "foundation",
  "garageStalls",
  "neighbors",
  "hoaPresence",
  "subdivision",
  "jurisdiction",
  "carpet",
  "road",
  "outbuilding",
  "fenced",
  "finishedBasement",
  "appliances",
] as const;

export type FactName = (typeof factNames)[number];

// The form's values, as typed: "439,900", "2.5", "true". Empty means not entered.
export type FactValues = Record<FactName, string>;

export const emptyFacts: FactValues = Object.fromEntries(factNames.map((name) => [name, ""])) as FactValues;

// Facts read from the listing page carry "from <site>"; uncertain ones (from its description)
// also say Check. Facts the person typed carry neither.
export type ReadFrom = { site: string; fields: ReadonlySet<string>; uncertain?: ReadonlySet<string> };

export type FactError = { field: string; message: string };

// --- Reading values in and out ---------------------------------------------------------------

function dollarsText(cents: number | null | undefined) {
  if (cents == null) return "";
  const whole = Math.trunc(cents / 100).toLocaleString("en-US");
  const fraction = Math.abs(cents % 100);
  return fraction === 0 ? whole : `${whole}.${String(fraction).padStart(2, "0")}`;
}

function numberText(value: number | null | undefined) {
  return value == null ? "" : String(value);
}

function flagText(value: boolean | null | undefined) {
  return value == null ? "" : String(value);
}

type StoredFacts = {
  [K in keyof ExtractedFacts]?: ExtractedFacts[K] | null;
} & { parkingSpaces?: number | null; summary?: string | null };

function factValues(facts: StoredFacts, traits: TraitFacts): FactValues {
  return {
    addressLine: facts.addressLine ?? "",
    city: facts.city ?? "",
    state: facts.state ?? "",
    zip: facts.zip ?? "",
    price: dollarsText(facts.priceCents),
    hoa: dollarsText(facts.hoaMonthlyCents),
    tax: dollarsText(facts.taxAnnualCents),
    beds: numberText(facts.beds),
    baths: numberText(facts.baths),
    sqft: numberText(facts.sqft),
    stories: numberText(traits.stories),
    lotSqft: numberText(facts.lotSqft),
    yearBuilt: numberText(facts.yearBuilt),
    daysOnMarket: numberText(facts.daysOnMarket),
    propertyType: facts.propertyType ?? "",
    status: facts.status ?? "",
    parkingSpaces: numberText(facts.parkingSpaces),
    garage: flagText(facts.garage),
    summary: facts.summary ?? "",
    hvac: traits.hvac ?? "",
    foundation: traits.foundation ?? "",
    garageStalls: numberText(traits.garageStalls),
    neighbors: traits.neighbors ?? "",
    hoaPresence: traits.hoa ?? "",
    subdivision: flagText(traits.subdivision),
    jurisdiction: traits.jurisdiction ?? "",
    carpet: traits.carpet ?? "",
    road: traits.road ?? "",
    outbuilding: flagText(traits.outbuilding),
    fenced: flagText(traits.fenced),
    finishedBasement: flagText(traits.finishedBasement),
    appliances: flagText(traits.appliances),
  };
}

// A stored home's facts, for Edit facts.
export function factsFromHome(facts: StoredFacts, traits: TraitFacts): FactValues {
  return factValues(facts, traits);
}

// Only the facts a listing read found. Stories is never read (docs/specs/decision-room.md).
export function factsFromRead(facts: ExtractedFacts, traits: TraitFacts): Partial<FactValues> {
  const all = factValues(facts, { ...traits, stories: null });
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== "")) as Partial<FactValues>;
}

// The read's "Check" labels (lib/listings/extract.ts) as form fields.
const uncertainLabels: Record<string, readonly FactName[]> = {
  Price: ["price"],
  Beds: ["beds"],
  Baths: ["baths"],
  "Living area": ["sqft"],
  Lot: ["lotSqft"],
  "Property type": ["propertyType"],
  "Year built": ["yearBuilt"],
  Garage: ["garage", "garageStalls"],
  HOA: ["hoa", "hoaPresence"],
  "Heat and cool": ["hvac"],
  Foundation: ["foundation"],
  Neighbors: ["neighbors"],
  Subdivision: ["subdivision"],
  City: ["jurisdiction"],
  Carpet: ["carpet"],
  Road: ["road"],
  Outbuilding: ["outbuilding"],
  "Fenced yard": ["fenced"],
  "Finished basement": ["finishedBasement"],
  Appliances: ["appliances"],
};

export function uncertainFields(labels: readonly string[]): Set<FactName> {
  return new Set(labels.flatMap((label) => uncertainLabels[label] ?? []));
}

// --- How a value reads in its row --------------------------------------------------------------

const moneyPattern = /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/;

// Cents for a typed dollar amount, by the same rule the actions use; null when it isn't one.
export function centsOf(text: string): number | null {
  const trimmed = text.trim();
  if (!moneyPattern.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.replaceAll(",", "").split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}

// A number for the preview card, or null while what was typed isn't one.
export function numberOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  return Number(trimmed);
}

export function addressText(values: Pick<FactValues, "addressLine" | "city" | "state" | "zip">) {
  const region = [values.state.trim(), values.zip.trim()].filter(Boolean).join(" ");
  return [values.addressLine.trim(), values.city.trim(), region].filter(Boolean).join(", ");
}

// The form's facts, with which of them came from the listing read (and which of those the read
// marked Check). Typing a fact makes it the person's.
export type Facts = { values: FactValues; read: ReadonlySet<FactName>; uncertain: ReadonlySet<FactName> };

export const noFields: ReadonlySet<FactName> = new Set();

function without(set: ReadonlySet<FactName>, name: FactName) {
  if (!set.has(name)) return set;
  const next = new Set(set);
  next.delete(name);
  return next;
}

export function withTyped(facts: Facts, name: FactName, value: string): Facts {
  return {
    values: { ...facts.values, [name]: value },
    read: without(facts.read, name),
    uncertain: without(facts.uncertain, name),
  };
}

// Read facts belong to the link they came from; typed facts stay.
export function dropRead(facts: Facts): Facts {
  if (facts.read.size === 0) return facts;
  const values = { ...facts.values };
  for (const name of facts.read) values[name] = "";
  return { values, read: noFields, uncertain: noFields };
}

// Add home: a typed fact wins over the read one, as before.
export function applyRead(facts: Facts, incoming: Partial<FactValues>, uncertain: ReadonlySet<FactName>): Facts {
  const values = { ...facts.values };
  // A repeated read of the same link keeps ownership of earlier read values.
  // Changing the link calls dropRead before this helper is used again.
  const read = new Set(facts.read);
  for (const [name, value] of Object.entries(incoming) as [FactName, string][]) {
    if (values[name].trim()) continue;
    values[name] = value;
    read.add(name);
  }
  return { values, read, uncertain: new Set([...facts.uncertain, ...uncertain].filter((name) => read.has(name))) };
}

// Edit facts: reading the listing again replaces what it found and keeps everything else.
export function replaceWithRead(facts: Facts, incoming: Partial<FactValues>, uncertain: ReadonlySet<FactName>): Facts {
  const read = new Set(Object.keys(incoming) as FactName[]);
  return {
    values: { ...facts.values, ...incoming },
    read,
    uncertain: new Set([...uncertain].filter((name) => read.has(name))),
  };
}
