// Getting the listing photo for homes saved before Realti kept one (docs/specs/ui-overhaul.md
// § Listing image). Only homes.image_url changes: a re-read here never touches a fact or its
// provenance, so nothing the household corrected is put back.

import { and, desc, eq, inArray, isNull, notExists } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { homes, photos } from "../db/schema";
import { acceptListingImageUrl } from "../listings/image-url";
import type { Source } from "../listings/parse-url";
import { readListing } from "../listings/read-listing";
import { logEvent } from "../log";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The sites Realti reads. A plain link has no listing page to read a photo from.
export const listingSources = ["zillow", "redfin", "realtor"] as const;

// How many homes one run reads, one after another, so a run stays inside one request.
export const listingPhotosPerRun = 12;

export type RefreshImageResult = { ok: true; found: boolean } | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" };

// Reads one home's listing once (the identified agent, the usual allowlists) and stores its photo
// when the page is this home's and the photo is on the site's own image host. A refused,
// mismatched, or photo-less read stores nothing. Buyer and partner only, as Edit facts is.
export async function refreshListingImage(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  fetchImpl?: typeof fetch,
): Promise<RefreshImageResult> {
  const access = await requireMember(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false, code: "not_found" };
  const [row] = await getDb()
    .select({ id: homes.id, source: homes.source, sourceUrl: homes.sourceUrl })
    .from(homes)
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
  if (!row) return { ok: false, code: "not_found" };
  const source = row.source as Source;
  if (source === "other") return { ok: true, found: false };

  const read = await readListing(row.sourceUrl, fetchImpl);
  if (!read.ok || !read.fetched || !read.matched) return { ok: true, found: false };
  const imageUrl = acceptListingImageUrl(read.imageUrl, source);
  if (!imageUrl) return { ok: true, found: false };

  await getDb()
    .update(homes)
    .set({ imageUrl })
    .where(and(eq(homes.id, row.id), eq(homes.searchId, searchId)));
  logEvent({ msg: "listing image stored", event: "home.updated", userId: access.userId, searchId, homeId: row.id });
  return { ok: true, found: true };
}

// The homes a run tries: on a listing site, with no listing photo and no photo of the household's
// own, newest first. These are the homes whose card shows the placeholder.
export async function homesWithoutPhotos(searchId: string, limit?: number) {
  const query = getDb()
    .select({ id: homes.id })
    .from(homes)
    .where(
      and(
        eq(homes.searchId, searchId),
        isNull(homes.imageUrl),
        inArray(homes.source, [...listingSources]),
        notExists(getDb().select({ id: photos.id }).from(photos).where(eq(photos.homeId, homes.id))),
      ),
    )
    .orderBy(desc(homes.createdAt), desc(homes.id));
  const rows = limit == null ? await query : await query.limit(limit);
  return rows.map((row) => row.id);
}
