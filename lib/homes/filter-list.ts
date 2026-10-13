import { propertyPhrase, statusPhrase } from "../criteria/format";
import { formatMoney } from "../money";
import { nyCalendarDate } from "./group-list";

export type HomeNarrowing = {
  match?: string;
  myVote?: string;
  status?: string;
  minBeds?: number;
  maxPriceCents?: number;
  q?: string;
  group?: string;
  addedBy?: string;
  propertyType?: string;
  site?: string;
  minBaths?: number;
  addedFrom?: string;
  addedThrough?: string;
};

export type FilterableHome = {
  addressLine: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  status: string | null;
  propertyType: string | null;
  source: string;
  displayHost: string;
  beds: number | null;
  baths: number | null;
  priceCents: number | null;
  matchOverall: string;
  myVote: "yes" | "maybe" | "no" | null;
  addedByUserId: string;
  addedByName: string;
  createdAt: string;
};

export type FilterView = {
  q: string;
  group: string;
  addedBy: string;
  status: string;
  propertyType: string;
  site: string;
  myVote: string;
  match: string;
  minBeds: string;
  minBaths: string;
  maxPrice: string;
  addedFrom: string;
  addedThrough: string;
};

function siteName(source: string, fallback: string) {
  if (source === "zillow") return "Zillow";
  if (source === "redfin") return "Redfin";
  if (source === "realtor") return "Realtor.com";
  return fallback;
}

export function dollarsToCents(raw: string): number | null {
  const text = raw.trim().replaceAll(",", "");
  if (!/^(\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [wholeRaw, frac = ""] = text.split(".");
  const whole = Number(wholeRaw);
  const fraction = Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) return null;
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents) || cents < 0) return null;
  return cents;
}

export function liveDollarsToCents(raw: string): number | null {
  const trimmed = raw.trim().replaceAll(",", "");
  if (!trimmed) return null;
  const text = trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  return dollarsToCents(text);
}

export function matchesHomeFilters(home: FilterableHome, filters: HomeNarrowing): boolean {
  const match = filters.match ?? "any";
  const myVote = filters.myVote ?? "any";
  const status = filters.status ?? "any";
  const addedBy = filters.addedBy ?? "any";
  const propertyType = filters.propertyType ?? "any";
  const site = filters.site ?? "any";
  if (match !== "any" && home.matchOverall !== match) return false;
  if (myVote === "unvoted" && home.myVote) return false;
  if (myVote !== "any" && myVote !== "unvoted" && home.myVote !== myVote) return false;
  if (status === "not_entered" && home.status != null) return false;
  if (status !== "any" && status !== "not_entered" && home.status !== status) return false;
  if (filters.minBeds != null && (home.beds == null || home.beds < filters.minBeds)) return false;
  if (filters.minBaths != null && (home.baths == null || home.baths < filters.minBaths)) return false;
  if (filters.maxPriceCents != null && (home.priceCents == null || home.priceCents > filters.maxPriceCents)) return false;
  if (filters.q) {
    const price = home.priceCents != null ? formatMoney(home.priceCents) : "";
    const dollars = home.priceCents != null ? String(Math.trunc(home.priceCents / 100)) : "";
    const blob = [
      home.addressLine,
      home.city,
      home.state,
      home.zip,
      home.status ? statusPhrase(home.status) : "",
      home.propertyType ? propertyPhrase(home.propertyType) : "",
      siteName(home.source, home.displayHost),
      home.addedByName,
      price,
      dollars,
    ]
      .filter((part) => part)
      .join(" ")
      .toLowerCase();
    if (!blob.includes(filters.q.trim().toLowerCase())) return false;
  }
  if (addedBy !== "any" && home.addedByUserId !== addedBy) return false;
  if (propertyType === "not_entered" && home.propertyType != null) return false;
  if (propertyType !== "any" && propertyType !== "not_entered" && home.propertyType !== propertyType) return false;
  if (site !== "any" && home.source !== site) return false;
  if (filters.addedFrom || filters.addedThrough) {
    const day = nyCalendarDate(new Date(home.createdAt));
    if (filters.addedFrom && day < filters.addedFrom) return false;
    if (filters.addedThrough && day > filters.addedThrough) return false;
  }
  return true;
}

export function filtersAreActive(filters: HomeNarrowing): boolean {
  return Boolean(
    (filters.match && filters.match !== "any") ||
      (filters.myVote && filters.myVote !== "any") ||
      (filters.status && filters.status !== "any") ||
      (filters.addedBy && filters.addedBy !== "any") ||
      (filters.propertyType && filters.propertyType !== "any") ||
      (filters.site && filters.site !== "any") ||
      filters.q ||
      filters.minBeds != null ||
      filters.minBaths != null ||
      filters.maxPriceCents != null ||
      filters.addedFrom ||
      filters.addedThrough,
  );
}

export function filterView(
  filters: HomeNarrowing,
  raw: { maxPrice?: string; minBeds?: string; minBaths?: string },
): FilterView {
  return {
    q: filters.q ?? "",
    group: filters.group && filters.group !== "" ? filters.group : "pile",
    addedBy: filters.addedBy ?? "any",
    status: filters.status ?? "any",
    propertyType: filters.propertyType ?? "any",
    site: filters.site ?? "any",
    myVote: filters.myVote ?? "any",
    match: filters.match ?? "any",
    minBeds: raw.minBeds || (filters.minBeds != null ? String(filters.minBeds) : ""),
    minBaths: raw.minBaths || (filters.minBaths != null ? String(filters.minBaths) : ""),
    maxPrice: raw.maxPrice || (filters.maxPriceCents != null ? String(filters.maxPriceCents / 100) : ""),
    addedFrom: filters.addedFrom ?? "",
    addedThrough: filters.addedThrough ?? "",
  };
}
