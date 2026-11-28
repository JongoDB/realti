import { lockSearchFence, searchAvailable } from "../data-rights/guards";
// Getting the listing photos for homes saved before Realti kept the gallery
// (docs/specs/listing-gallery.md § Backfill). Only homes.listing_photo_urls and homes.image_url
// change: a re-read here never touches a fact or its provenance, so nothing the household
// corrected is put back.

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { homes } from "../db/schema";
import { acceptListingPhotoUrls } from "../listings/image-url";
import type { Source } from "../listings/parse-url";
import { parseListingUrl } from "../listings/parse-url";
import { isListingLimitFailure, readForMember } from "../listings/read-for-member";
import { siteDisplayAllowed, siteKeyForUrl, siteReadAllowed } from "../listings/site-controls";
import type { ListingLimitFailure } from "../rate-limits";
import { logEvent } from "../log";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The sites Realti reads. A plain link has no listing page to read a photo from.
export const listingSources = ["zillow", "redfin", "realtor"] as const;

// How many homes one run reads, one after another, so a run stays inside one request.
export const listingPhotosPerRun = 12;

export type RefreshPhotosResult =
  | { ok: true; found: boolean; attempted: boolean }
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" }
  | ListingLimitFailure;

// Reads one home's listing once (the identified agent, the usual allowlists). When the page is this
// home's, it stores the gallery, and the cover when the gallery has photos; a page with none stores
// {} so the home is not tried again. A refused or mismatched read stores nothing, so the home stays
// a candidate. Buyer and partner only, as Edit facts is.
export async function refreshListingPhotos(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  fetchImpl?: typeof fetch,
): Promise<RefreshPhotosResult> {
  const access = await requireMember(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false, code: "not_found" };
  const [row] = await getDb()
    .select({ id: homes.id, source: homes.source, sourceUrl: homes.sourceUrl })
    .from(homes)
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
  if (!row) return { ok: false, code: "not_found" };
  const source = row.source as Source;
  const parsed = parseListingUrl(row.sourceUrl);
  if (source === "other" || !parsed.ok || parsed.source === "other") return { ok: true, found: false, attempted: false };

  // A switched-off site is not tried: no request, and the home stays a candidate for later
  // (docs/specs/listing-feed.md § Pre-beta mitigations).
  const site = siteKeyForUrl(row.sourceUrl);
  if (!site || !await siteReadAllowed(site) || !await siteDisplayAllowed(site)) return { ok: true, found: false, attempted: false };
  const read = await readForMember(access, { kind: "listing", url: row.sourceUrl }, fetchImpl);
  if (isListingLimitFailure(read)) return read;
  // A refused page whose address came from the link carries a notice and no page to read.
  if (!read.ok || !read.fetched || !read.matched || read.notice) return { ok: true, found: false, attempted: true };
  const gallery = acceptListingPhotoUrls(read.photoUrls, source) ?? [];

  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx
      .update(homes)
      .set(gallery.length > 0 ? { listingPhotoUrls: gallery, imageUrl: gallery[0] } : { listingPhotoUrls: gallery })
      .where(and(eq(homes.id, row.id), eq(homes.searchId, searchId)));
    logEvent({ msg: "listing photos stored", event: "home.updated", userId: access.userId, searchId, homeId: row.id });
    return { ok: true, found: gallery.length > 0, attempted: true };
  });
}

// The homes a run tries: on a listing site and never read for their gallery, newest first. Homes
// with the household's own photos are included, since listing photos come first in the gallery.
export async function homesMissingListingPhotos(searchId: string, limit?: number) {
  if (!await searchAvailable(getDb(), searchId)) return [];
  const query = getDb()
    .select({ id: homes.id })
    .from(homes)
    .where(
      and(eq(homes.searchId, searchId), isNull(homes.listingPhotoUrls), inArray(homes.source, [...listingSources])),
    )
    .orderBy(desc(homes.createdAt), desc(homes.id));
  const rows = limit == null ? await query : await query.limit(limit);
  return rows.map((row) => row.id);
}
