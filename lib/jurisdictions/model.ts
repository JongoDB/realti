import { createHash } from "node:crypto";

export type Address = { addressLine: string | null; city: string | null; state: string | null; zip: string | null };
export const sourceUrl = "https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html";
export type Lookup = {
  version: 1;
  status: "pending" | "resolved" | "partial" | "no_match" | "ambiguous" | "unavailable" | "insufficient_address";
  placeStatus: "present" | "not_in_place" | "unavailable";
  attemptedAt: string;
  resolvedAt: string | null;
  requestedBenchmark: { name: string; id: string | null };
  requestedVintage: { name: string; id: string | null };
  returnedBenchmark: { name: string | null; id: string | null } | null;
  returnedVintage: { name: string | null; id: string | null } | null;
  sourceUrl: string;
  retryAfter: string | null;
  errorCode: string | null;
  attemptId?: string;
  leaseUntil?: string;
};
const emptyGeography = {
  jurisdictionState: null, stateFips: null, countyFips: null, countyName: null,
  countySubdivisionGeoid: null, countySubdivisionName: null, countySubdivisionLsadc: null, countySubdivisionFuncstat: null,
  placeGeoid: null, placeName: null, placeKind: null,
  unifiedSchoolDistrictGeoid: null, unifiedSchoolDistrictName: null,
  elementarySchoolDistrictGeoid: null, elementarySchoolDistrictName: null,
  secondarySchoolDistrictGeoid: null, secondarySchoolDistrictName: null,
  censusTractGeoid: null, censusTractName: null,
};
export type Facts = { [K in keyof typeof emptyGeography]: string | null } & { geocodeLatitude: number | null; geocodeLongitude: number | null };
export const emptyFacts: Facts = { ...emptyGeography, geocodeLatitude: null, geocodeLongitude: null };
export type Jurisdictions = Facts & { lookup: Omit<Lookup, "attemptId" | "leaseUntil"> | null };
export const clearedJurisdictions = { ...emptyFacts, jurisdictionAddressKey: null, jurisdictionLookup: null };

export function normalizedAddress(address: Address): Address {
  const clean = (value: string | null) => value?.trim().replace(/\s+/g, " ") || null;
  return { addressLine: clean(address.addressLine), city: clean(address.city), state: clean(address.state)?.toUpperCase() ?? null, zip: clean(address.zip) };
}
export function addressKey(address: Address): string {
  const { addressLine, city, state, zip } = normalizedAddress(address);
  return createHash("sha256").update(JSON.stringify([addressLine, city, state, zip])).digest("hex");
}
export function sufficientAddress(address: Address): boolean {
  return Boolean(address.addressLine && (address.zip || (address.city && address.state)));
}
export function newLookup(now: number): Lookup {
  return { version: 1, status: "pending", placeStatus: "unavailable", attemptedAt: new Date(now).toISOString(), resolvedAt: null,
    requestedBenchmark: { name: "Public_AR_Current", id: null }, requestedVintage: { name: "Current_Current", id: null },
    returnedBenchmark: null, returnedVintage: null, sourceUrl, retryAfter: null, errorCode: null };
}
export function currentJurisdictions(row: Address & Facts & { jurisdictionAddressKey: string | null; jurisdictionLookup: Lookup | null }): Jurisdictions {
  if (addressKey(row) !== row.jurisdictionAddressKey) return { ...emptyFacts, lookup: null };
  const facts = Object.fromEntries(Object.keys(emptyFacts).map(key => [key, row[key as keyof Facts]])) as Facts;
  const lookup = row.jurisdictionLookup;
  // Explicit projection keeps internal lease fields off every DTO.
  return { ...facts, lookup: lookup ? {
    version: lookup.version, status: lookup.status, placeStatus: lookup.placeStatus, attemptedAt: lookup.attemptedAt,
    resolvedAt: lookup.resolvedAt, requestedBenchmark: lookup.requestedBenchmark, requestedVintage: lookup.requestedVintage,
    returnedBenchmark: lookup.returnedBenchmark, returnedVintage: lookup.returnedVintage, sourceUrl: lookup.sourceUrl,
    retryAfter: lookup.retryAfter, errorCode: lookup.errorCode,
  } : null };
}
export function lookupEligible(row: Address & { jurisdictionAddressKey: string | null; jurisdictionLookup: Lookup | null }, now: number): boolean {
  if (addressKey(row) !== row.jurisdictionAddressKey) return true;
  const lookup = row.jurisdictionLookup;
  if (!lookup) return true;
  if (lookup.status === "resolved" || lookup.status === "partial") return false;
  if (lookup.status === "pending") return !lookup.leaseUntil || Date.parse(lookup.leaseUntil) <= now;
  return !lookup.retryAfter || Date.parse(lookup.retryAfter) <= now;
}

// The stored Census point, only while the lookup is settled for the home's current address.
// Shared by property facts (lib/property-facts/context.ts) and the home page's map links
// (docs/specs/property-map.md), so both use the same location.
export function currentPoint(home: Address & {
  jurisdictionAddressKey: string | null; jurisdictionLookup: { status?: string; leaseUntil?: string | null } | null;
  geocodeLatitude: number | null; geocodeLongitude: number | null;
}, now: number): { latitude: number; longitude: number } | null {
  const lookup = home.jurisdictionLookup;
  const pending = lookup?.status === "pending" && !!lookup.leaseUntil && Date.parse(lookup.leaseUntil) > now;
  const current = home.jurisdictionAddressKey === addressKey(home) && !pending && (lookup?.status === "resolved" || lookup?.status === "partial");
  const latitude = home.geocodeLatitude, longitude = home.geocodeLongitude;
  return current && latitude !== null && longitude !== null && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}
