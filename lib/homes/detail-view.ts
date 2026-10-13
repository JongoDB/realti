// What the home detail page shows, worked out from the home, the brief, and the members
// (docs/specs/ui-overhaul.md § Home detail). Pure functions, so the page and its tests share them.

import type { Role } from "../authz";
import { acrePhrase } from "../brief/format";
import type { BuyerBrief, TraitFacts } from "../brief/model";
import { propertyTypeValues } from "../brief/model";
import type { BriefHome, BriefRule, BriefScore } from "../brief/score";
import { propertyPhrase, statusPhrase } from "../criteria/format";
import { formatMoney } from "../money";
import type { VoteValue } from "./collaborate";
import { lotAcresText, statNumber } from "./stats";

// Dates read in the household's time, as the rest of Realti does (lib/homes/group-list.ts).
const timeZone = "America/New_York";

function calendarParts(value: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return { year: part("year"), month: part("month"), day: part("day") };
}

function dayKey(value: Date) {
  const { year, month, day } = calendarParts(value);
  return `${year}-${month}-${day}`;
}

// "Oct 11", or "Dec 30, 2025" when it isn't this year.
export function shortDate(iso: string, now: Date = new Date()) {
  const when = calendarParts(new Date(iso));
  const date = `${when.month} ${when.day}`;
  return when.year === calendarParts(now).year ? date : `${date}, ${when.year}`;
}

// "just now", "25m ago", "2h ago" (today), "yesterday", then the date.
export function relativeTime(iso: string, now: Date = new Date()) {
  const when = new Date(iso);
  const minutes = Math.floor((now.getTime() - when.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (dayKey(when) === dayKey(now)) return `${Math.floor(minutes / 60)}h ago`;
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (dayKey(when) === dayKey(yesterday)) return "yesterday";
  return shortDate(iso, now);
}

// "Mooresville, NC 28115", leaving out what is missing.
export function cityLine(parts: { city: string | null; state: string | null; zip: string | null }) {
  const city = parts.city?.trim() ?? "";
  const region = [parts.state?.trim() ?? "", parts.zip?.trim() ?? ""].filter(Boolean).join(" ");
  const line = [city, region].filter(Boolean).join(", ");
  return line || null;
}

function firstName(name: string | null | undefined) {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

// <realtor> in the copy: the realtor's first name, or "your realtor" when the search has none.
// With two realtors, the first by name.
export function detailRealtorName(members: readonly { name: string | null; role: Role }[]) {
  const names = members
    .filter((member) => member.role === "realtor")
    .map((member) => firstName(member.name))
    .filter((name): name is string => name != null)
    .sort((a, b) => a.localeCompare(b));
  return names[0] ?? "your realtor";
}

// Whole dollars per square foot, in cents ("$162").
export function pricePerSqftCents(priceCents: number | null, sqft: number | null) {
  if (priceCents == null || sqft == null || sqft <= 0) return null;
  return Math.round(priceCents / sqft / 100) * 100;
}

function counted(count: number, one: string, many: string) {
  return `${statNumber(count)} ${count === 1 ? one : many}`;
}

function joinOr(words: readonly string[]) {
  if (words.length <= 1) return words[0] ?? "";
  if (words.length === 2) return `${words[0]} or ${words[1]}`;
  return `${words.slice(0, -1).join(", ")}, or ${words.at(-1)}`;
}

// The first phrase keeps its capital; the rest read mid-sentence ("For sale or pending").
function phraseList(phrases: readonly string[]) {
  return joinOr(phrases.map((phrase, index) => (index === 0 ? phrase : lowerFirst(phrase))));
}

function lowerFirst(phrase: string) {
  return /^[A-Z][a-z]/.test(phrase) ? phrase[0].toLowerCase() + phrase.slice(1) : phrase;
}

function homeTypeSentence(allowed: readonly string[]) {
  if (allowed.length <= 3) return phraseList(allowed.map((value) => propertyPhrase(value)));
  const left = propertyTypeValues.filter((value) => !allowed.includes(value));
  return `Not ${lowerFirst(joinOr(left.map((value) => propertyPhrase(value))))}`;
}

// A required rule in words, as the mockup reads it ("3 or more beds"), and the fact that answers it.
const ruleWords: Record<string, { sentence: (brief: BuyerBrief) => string; field: string }> = {
  minPriceCents: { sentence: (b) => `Price ${formatMoney(b.minPriceCents ?? 0)} or more`, field: "price" },
  maxPriceCents: { sentence: (b) => `Price up to ${formatMoney(b.maxPriceCents ?? 0)}`, field: "price" },
  minPricePerSqftCents: { sentence: (b) => `${formatMoney(b.minPricePerSqftCents ?? 0)} per sqft or more`, field: "price" },
  maxPricePerSqftCents: { sentence: (b) => `Up to ${formatMoney(b.maxPricePerSqftCents ?? 0)} per sqft`, field: "price" },
  minBeds: { sentence: (b) => `${statNumber(b.minBeds ?? 0)} or more beds`, field: "beds" },
  maxBeds: { sentence: (b) => `Up to ${counted(b.maxBeds ?? 0, "bed", "beds")}`, field: "beds" },
  minBaths: { sentence: (b) => `${statNumber(b.minBaths ?? 0)} or more baths`, field: "baths" },
  maxBaths: { sentence: (b) => `Up to ${counted(b.maxBaths ?? 0, "bath", "baths")}`, field: "baths" },
  minSqft: { sentence: (b) => `${statNumber(b.minSqft ?? 0)} sqft or more`, field: "sqft" },
  maxSqft: { sentence: (b) => `Up to ${statNumber(b.maxSqft ?? 0)} sqft`, field: "sqft" },
  minAcres: { sentence: (b) => `Lot of ${acrePhrase(b.minAcres ?? 0)} or more`, field: "lotSqft" },
  maxAcres: { sentence: (b) => `Lot up to ${acrePhrase(b.maxAcres ?? 0)}`, field: "lotSqft" },
  allowedPropertyTypes: { sentence: (b) => homeTypeSentence(b.allowedPropertyTypes ?? []), field: "propertyType" },
  allowedStatuses: {
    sentence: (b) => phraseList((b.allowedStatuses ?? []).map((value) => statusPhrase(value))),
    field: "status",
  },
  allowedCities: { sentence: (b) => `In ${joinOr(b.allowedCities ?? [])}`, field: "city" },
  allowedStates: { sentence: (b) => `In ${joinOr(b.allowedStates ?? [])}`, field: "state" },
  allowedZips: { sentence: (b) => `ZIP ${joinOr(b.allowedZips ?? [])}`, field: "zip" },
  minYearBuilt: { sentence: (b) => `Built in ${b.minYearBuilt} or later`, field: "yearBuilt" },
  maxYearBuilt: { sentence: (b) => `Built in ${b.maxYearBuilt} or earlier`, field: "yearBuilt" },
  minDaysOnMarket: {
    sentence: (b) => `${counted(b.minDaysOnMarket ?? 0, "day", "days")} or more on market`,
    field: "daysOnMarket",
  },
  maxDaysOnMarket: {
    sentence: (b) => `Up to ${counted(b.maxDaysOnMarket ?? 0, "day", "days")} on market`,
    field: "daysOnMarket",
  },
  maxHoaMonthlyCents: { sentence: (b) => `HOA up to ${formatMoney(b.maxHoaMonthlyCents ?? 0)} a month`, field: "hoa" },
  maxTaxAnnualCents: { sentence: (b) => `Tax up to ${formatMoney(b.maxTaxAnnualCents ?? 0)} a year`, field: "tax" },
  requireForcedAir: { sentence: () => "Forced air", field: "hvac" },
  foundationCrawlOrBasement: { sentence: () => "Crawl space or basement", field: "foundation" },
  minGarageStalls: { sentence: (b) => `${b.minGarageStalls}-car garage or more`, field: "garageStalls" },
  maxGarageStalls: { sentence: (b) => `Up to a ${b.maxGarageStalls}-car garage`, field: "garageStalls" },
  minParkingSpaces: {
    sentence: (b) => `${statNumber(b.minParkingSpaces ?? 0)} or more parking spaces`,
    field: "parkingSpaces",
  },
  maxParkingSpaces: {
    sentence: (b) => `Up to ${counted(b.maxParkingSpaces ?? 0, "parking space", "parking spaces")}`,
    field: "parkingSpaces",
  },
  minStories: { sentence: (b) => `${statNumber(b.minStories ?? 0)} or more stories`, field: "stories" },
  maxStories: { sentence: (b) => `Up to ${counted(b.maxStories ?? 0, "story", "stories")}`, field: "stories" },
  neighborsNoneOrMinimal: { sentence: () => "Few or no neighbors", field: "neighbors" },
  hoaNone: { sentence: () => "No HOA", field: "hoaPresence" },
  noSubdivision: { sentence: () => "Not in a subdivision", field: "subdivision" },
  outsideCity: { sentence: () => "Outside city limits", field: "jurisdiction" },
  carpetNoneOrMinimal: { sentence: () => "Little or no carpet", field: "carpet" },
  quietRoad: { sentence: () => "On a quiet road", field: "road" },
};

const hvacWords: Record<string, string> = { forced_air: "Forced air", other: "Other" };
const foundationWords: Record<string, string> = { crawl: "Crawl space", basement: "Basement", slab: "Slab", other: "Other" };
const neighborWords: Record<string, string> = { none: "None", minimal: "Few", typical: "Typical", close: "Close by" };
const jurisdictionWords: Record<string, string> = { outside_city: "Outside", inside_city: "Inside" };
const carpetWords: Record<string, string> = { none: "None", minimal: "A little", extensive: "A lot" };
const roadWords: Record<string, string> = { quiet: "Quiet", moderate: "Moderate", highway: "Highway" };

function yesNo(value: boolean | null | undefined) {
  return value == null ? null : value ? "Yes" : "No";
}

function stalls(home: Pick<BriefHome, "traits" | "parkingSpaces" | "garage">) {
  if (home.traits.garageStalls != null) return home.traits.garageStalls;
  if (home.parkingSpaces != null) return home.parkingSpaces;
  if (home.garage === false) return 0;
  return null;
}

function hoaValue(hoaMonthlyCents: number | null | undefined, traits: TraitFacts) {
  if (hoaMonthlyCents === 0) return "None";
  if (hoaMonthlyCents != null) return `${formatMoney(hoaMonthlyCents)} a month`;
  if (traits.hoa === "none") return "None";
  if (traits.hoa === "yes") return "Yes";
  return null;
}

// The home's own value for a rule, or null when the fact isn't known.
function ruleValue(key: string, home: BriefHome): string | null {
  const number = (value: number | null | undefined) => (value == null ? null : statNumber(value));
  switch (key) {
    case "minPriceCents":
    case "maxPriceCents":
      return home.priceCents == null ? null : formatMoney(home.priceCents);
    case "minPricePerSqftCents":
    case "maxPricePerSqftCents": {
      const perSqft = pricePerSqftCents(home.priceCents, home.sqft);
      return perSqft == null ? null : formatMoney(perSqft);
    }
    case "minBeds":
    case "maxBeds":
      return number(home.beds);
    case "minBaths":
    case "maxBaths":
      return number(home.baths);
    case "minSqft":
    case "maxSqft":
      return number(home.sqft);
    case "minAcres":
    case "maxAcres":
      return home.lotSqft == null ? null : `${lotAcresText(home.lotSqft)} ac`;
    case "allowedPropertyTypes":
      return home.propertyType ? propertyPhrase(home.propertyType) : null;
    case "allowedStatuses":
      return home.status ? statusPhrase(home.status) : null;
    case "allowedCities":
      return home.city?.trim() || null;
    case "allowedStates":
      return home.state?.trim().toUpperCase() || null;
    case "allowedZips":
      return home.zip?.trim() || null;
    case "minYearBuilt":
    case "maxYearBuilt":
      return home.yearBuilt == null ? null : String(home.yearBuilt);
    case "minDaysOnMarket":
    case "maxDaysOnMarket":
      return number(home.daysOnMarket);
    case "maxHoaMonthlyCents":
    case "hoaNone":
      return hoaValue(home.hoaMonthlyCents, home.traits);
    case "maxTaxAnnualCents":
      return home.taxAnnualCents == null ? null : `${formatMoney(home.taxAnnualCents)} a year`;
    case "requireForcedAir":
      return home.traits.hvac ? hvacWords[home.traits.hvac] : null;
    case "foundationCrawlOrBasement":
      return home.traits.foundation ? foundationWords[home.traits.foundation] : null;
    case "minGarageStalls":
    case "maxGarageStalls":
      return number(stalls(home));
    case "minParkingSpaces":
    case "maxParkingSpaces":
      return number(home.parkingSpaces);
    case "minStories":
    case "maxStories":
      return number(home.traits.stories);
    case "neighborsNoneOrMinimal":
      return home.traits.neighbors ? neighborWords[home.traits.neighbors] : null;
    case "noSubdivision":
      return yesNo(home.traits.subdivision);
    case "outsideCity":
      return home.traits.jurisdiction ? jurisdictionWords[home.traits.jurisdiction] : null;
    case "carpetNoneOrMinimal":
      return home.traits.carpet ? carpetWords[home.traits.carpet] : null;
    case "quietRoad":
      return home.traits.road ? roadWords[home.traits.road] : null;
    default:
      return null;
  }
}

export type FitRow = {
  key: string;
  sentence: string;
  // The home's value, or null when the fact isn't known.
  value: string | null;
  result: "pass" | "fail" | "unknown";
  // The Edit facts field that answers the rule (app/s/[searchId]/homes/fact-fields.tsx).
  field: string;
};

const resultOrder = { fail: 0, unknown: 1, pass: 2 } as const;

// One row per required rule: failed first, then unknown, then passed, each in brief order.
// Extras are left out; they don't rule a home in or out.
export function fitRows(brief: BuyerBrief, score: BriefScore, home: BriefHome): FitRow[] {
  return score.rules
    .filter((rule): rule is BriefRule & { result: FitRow["result"] } => rule.kind === "required" && rule.result !== "miss")
    .map((rule) => {
      const words = ruleWords[rule.key];
      return {
        key: rule.key,
        sentence: words ? words.sentence(brief) : rule.label,
        value: ruleValue(rule.key, home),
        result: rule.result,
        field: words?.field ?? "summary",
      };
    })
    .map((row, index) => ({ row, index }))
    .sort((a, b) => resultOrder[a.row.result] - resultOrder[b.row.result] || a.index - b.index)
    .map(({ row }) => row);
}

// The brief's extras the home has, or null when the brief has none.
export function extrasHits(score: BriefScore) {
  const extras = score.rules.filter((rule) => rule.kind === "bonus");
  if (extras.length === 0) return null;
  return { hits: extras.filter((rule) => rule.result === "pass").map((rule) => rule.label), total: extras.length };
}

export type FactInput = {
  priceCents: number | null;
  sqft: number | null;
  lotSqft: number | null;
  hoaMonthlyCents: number | null;
  taxAnnualCents: number | null;
  yearBuilt: number | null;
  daysOnMarket: number | null;
  propertyType: string | null;
  parkingSpaces: number | null;
  garage: boolean | null;
  summary: string | null;
};

export type FactRow = {
  key: string;
  label: string;
  value: string;
  // Desktop shows year built in the stat grid and price per sqft in the decision panel.
  phoneOnly?: boolean;
  // Spans the whole list (the summary).
  wide?: boolean;
};

// The Facts card: formatted values, empty facts left out (docs/specs/ui-overhaul.md § Home detail).
// Beds, baths, size, and status are in the header already.
export function factRows(facts: FactInput, traits: TraitFacts): FactRow[] {
  const garageStalls = stalls({ traits, parkingSpaces: null, garage: facts.garage });
  const perSqft = pricePerSqftCents(facts.priceCents, facts.sqft);
  const flag = (value: boolean | null | undefined) => yesNo(value);
  const rows: (FactRow | null)[] = [
    facts.yearBuilt != null ? { key: "yearBuilt", label: "Year built", value: String(facts.yearBuilt), phoneOnly: true } : null,
    facts.propertyType ? { key: "propertyType", label: "Home type", value: propertyPhrase(facts.propertyType) } : null,
    (() => {
      const value = hoaValue(facts.hoaMonthlyCents, traits);
      return value ? { key: "hoa", label: "HOA", value } : null;
    })(),
    facts.taxAnnualCents != null
      ? { key: "tax", label: "Property tax", value: `${formatMoney(facts.taxAnnualCents)} a year` }
      : null,
    garageStalls != null
      ? {
          key: "garage",
          label: "Garage",
          value: garageStalls === 0 ? "None" : counted(garageStalls, "stall", "stalls"),
        }
      : facts.garage
        ? { key: "garage", label: "Garage", value: "Yes" }
        : null,
    facts.daysOnMarket != null ? { key: "daysOnMarket", label: "Days on market", value: statNumber(facts.daysOnMarket) } : null,
    perSqft != null ? { key: "pricePerSqft", label: "Price per sqft", value: formatMoney(perSqft), phoneOnly: true } : null,
    facts.lotSqft != null ? { key: "lotSqft", label: "Lot", value: `${statNumber(facts.lotSqft)} sqft` } : null,
    facts.parkingSpaces != null
      ? { key: "parkingSpaces", label: "Parking", value: counted(facts.parkingSpaces, "space", "spaces") }
      : null,
    traits.stories != null ? { key: "stories", label: "Stories", value: statNumber(traits.stories) } : null,
    traits.hvac ? { key: "hvac", label: "Heating", value: hvacWords[traits.hvac] } : null,
    traits.foundation ? { key: "foundation", label: "Foundation", value: foundationWords[traits.foundation] } : null,
    traits.neighbors ? { key: "neighbors", label: "Neighbors", value: neighborWords[traits.neighbors] } : null,
    flag(traits.subdivision) ? { key: "subdivision", label: "Subdivision", value: flag(traits.subdivision) ?? "" } : null,
    traits.jurisdiction ? { key: "jurisdiction", label: "City limits", value: jurisdictionWords[traits.jurisdiction] } : null,
    traits.carpet ? { key: "carpet", label: "Carpet", value: carpetWords[traits.carpet] } : null,
    traits.road ? { key: "road", label: "Road", value: roadWords[traits.road] } : null,
    flag(traits.outbuilding) ? { key: "outbuilding", label: "Outbuilding", value: flag(traits.outbuilding) ?? "" } : null,
    flag(traits.fenced) ? { key: "fenced", label: "Fenced yard", value: flag(traits.fenced) ?? "" } : null,
    flag(traits.finishedBasement)
      ? { key: "finishedBasement", label: "Finished basement", value: flag(traits.finishedBasement) ?? "" }
      : null,
    flag(traits.appliances) ? { key: "appliances", label: "Appliances included", value: flag(traits.appliances) ?? "" } : null,
    facts.summary?.trim() ? { key: "summary", label: "Summary", value: facts.summary.trim(), wide: true } : null,
  ];
  return rows.filter((row): row is FactRow => row != null);
}

export type VerdictVote = {
  userId: string;
  displayName: string;
  role: Role;
  formerMember: boolean;
  vote: VoteValue;
  note: string | null;
};

export type VerdictRow = {
  userId: string;
  name: string;
  // The role a vote was cast in (it is snapshotted), else the member's role now.
  role: Role;
  you: boolean;
  formerMember: boolean;
  vote: VoteValue | null;
  note: string | null;
};

const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

// One row per active member, voted or not, then each former member who voted. Members sort by
// role (buyer, partner, family, realtor), then name.
export function verdictRows(input: {
  members: readonly { userId: string; name: string; role: Role }[];
  votes: readonly VerdictVote[];
  viewerId: string;
}): VerdictRow[] {
  const byUser = new Map(input.votes.map((vote) => [vote.userId, vote]));
  const sortKey = (a: VerdictRow, b: VerdictRow) =>
    roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId);
  const active: VerdictRow[] = input.members.map((member) => {
    const vote = byUser.get(member.userId);
    return {
      userId: member.userId,
      name: member.name,
      role: vote?.role ?? member.role,
      you: member.userId === input.viewerId,
      formerMember: false,
      vote: vote?.vote ?? null,
      note: vote?.note ?? null,
    };
  });
  const memberIds = new Set(input.members.map((member) => member.userId));
  const former: VerdictRow[] = input.votes
    .filter((vote) => !memberIds.has(vote.userId))
    .map((vote) => ({
      userId: vote.userId,
      name: vote.displayName,
      role: vote.role,
      you: vote.userId === input.viewerId,
      formerMember: true,
      vote: vote.vote,
      note: vote.note,
    }));
  return [...active.sort(sortKey), ...former.sort(sortKey)];
}
