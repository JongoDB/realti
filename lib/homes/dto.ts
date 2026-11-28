import { acceptListingImageUrl, acceptListingPhotoUrls } from "../listings/image-url";
import type { Source } from "../listings/parse-url";

export function mapInt8(value: string | number | bigint | null | undefined): number | null {
  if (value == null) return null;
  const numeric = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric;
}

export function mapDecimal(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric;
}

export function mapHomeFacts(row: {
  addressLine: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  priceCents: string | number | bigint | null;
  beds: string | number | null;
  baths: string | number | null;
  sqft: number | null;
  lotSqft: number | null;
  hoaMonthlyCents: string | number | bigint | null;
  taxAnnualCents: string | number | bigint | null;
  yearBuilt: number | null;
  daysOnMarket: number | null;
  propertyType: string | null;
  status: string | null;
  parkingSpaces: string | number | null;
  garage: boolean | null;
  summary: string | null;
}) {
  return {
    addressLine: row.addressLine,
    city: row.city,
    state: row.state,
    zip: row.zip,
    priceCents: mapInt8(row.priceCents),
    beds: mapDecimal(row.beds),
    baths: mapDecimal(row.baths),
    sqft: row.sqft,
    lotSqft: row.lotSqft,
    hoaMonthlyCents: mapInt8(row.hoaMonthlyCents),
    taxAnnualCents: mapInt8(row.taxAnnualCents),
    yearBuilt: row.yearBuilt,
    daysOnMarket: row.daysOnMarket,
    propertyType: row.propertyType,
    status: row.status,
    parkingSpaces: mapDecimal(row.parkingSpaces),
    garage: row.garage,
    summary: row.summary,
  };
}

export function userProvenance(value: unknown): Record<string, "user" | "listing"> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  // Read only recognized source labels. The writer preserves untouched historical
  // JSON directly; this filtered DTO must never be used to rebuild stored history.
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, "user" | "listing"] =>
    entry[1] === "user" || entry[1] === "listing"));
}

// Stored images passed the allowlist on save. Checking again keeps any other write off the page.
// displayOff is the set of sites whose media is switched off (lib/listings/site-controls.ts,
// docs/specs/listing-feed.md § Pre-beta mitigations): their cover and gallery show as none.
export function listingImageUrl(row: { source: string; imageUrl: string | null }, displayOff: ReadonlySet<string>): string | null {
  if (displayOff.has(row.source)) return null;
  return acceptListingImageUrl(row.imageUrl, row.source as Source);
}

// The stored gallery, every element checked again the same way (docs/specs/listing-gallery.md
// § Store). A gallery never read and one read with no photos both show as none.
// True only when the home has stored listing photos that are hidden because their site's display is
// off, so the page can say so instead of "No photo yet." (Darlene, #112).
export function listingPhotosHidden(row: { source: string; imageUrl: string | null; listingPhotoUrls: string[] | null }, displayOff: ReadonlySet<string>): boolean {
  if (!displayOff.has(row.source)) return false;
  return listingImageUrl(row, new Set()) !== null || listingPhotoUrls(row, new Set()).length > 0;
}

export function listingPhotoUrls(row: { source: string; listingPhotoUrls: string[] | null }, displayOff: ReadonlySet<string>): string[] {
  if (displayOff.has(row.source)) return [];
  return acceptListingPhotoUrls(row.listingPhotoUrls, row.source as Source) ?? [];
}
