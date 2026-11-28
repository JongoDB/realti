import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { deals, homes, memberships, participants, photos, plans, user } from "@/lib/db/schema";
import { listingImageUrl, listingPhotosHidden } from "@/lib/homes/dto";
import { listingDisplayOff } from "@/lib/listings/site-controls";
import type { Source } from "@/lib/listings/parse-url";
import { countHomes, countSentIntents } from "@/lib/searches/counts";

export type SearchCard = {
  deletion?: import("@/lib/data-rights/deletion").SearchDeletionStatus;
  searchId: string;
  name: string;
  role: string;
  homeCount: number;
  buyer: { name: string | null; email: string } | null;
  onDeal: boolean;
  // Offer requests waiting on the realtor (status sent), the same count for every role.
  sentIntentCount: number;
  // The newest home with a picture, else the newest home; null when the search has none. Its
  // picture is the listing's first photo, else the first uploaded one (HomeImage).
  home: { street: string; source: Source; imageUrl: string | null; cover: string | null; photosHidden: boolean } | null;
  // The search's realtors, for realtorName (lib/names.ts).
  realtors: { name: string | null; email: string; role: string }[];
};

// What each card on "/" shows (docs/specs/ui-overhaul.md § Switcher). The caller has already
// limited the rows to the viewer's active memberships.
export async function loadSearchCards(rows: readonly { searchId: string; name: string; role: string }[], userId: string): Promise<SearchCard[]> {
  const realtorSearchIds = rows.filter(row => row.role === "realtor").map(row => row.searchId);
  // The Leave warning is advisory. Read all card participation in one SELECT;
  // the Leave command remains responsible for authorization and retirement.
  const participation = realtorSearchIds.length === 0 ? [] : await getDb()
    .selectDistinct({ searchId: plans.searchId }).from(participants)
    .innerJoin(deals, eq(deals.id, participants.dealId))
    .innerJoin(plans, eq(plans.id, deals.planId))
    .where(and(eq(participants.userId, userId), isNull(participants.removedAt), inArray(plans.searchId, realtorSearchIds)));
  const onDeal = new Set(participation.map(row => row.searchId));
  const displayOff = await listingDisplayOff();
  return Promise.all(
    rows.map(async (row) => {
      const [homeCount, sentIntentCount, recent, realtors, buyers] = await Promise.all([
        countHomes(row.searchId),
        countSentIntents(row.searchId),
        getDb()
          .select({
            id: homes.id,
            addressLine: homes.addressLine,
            city: homes.city,
            source: homes.source,
            imageUrl: homes.imageUrl,
            listingPhotoUrls: homes.listingPhotoUrls,
          })
          .from(homes)
          .where(eq(homes.searchId, row.searchId))
          .orderBy(desc(homes.createdAt))
          .limit(24),
        getDb()
          .select({ name: user.name, email: user.email, role: memberships.role })
          .from(memberships)
          .innerJoin(user, eq(user.id, memberships.userId))
          .where(
            and(eq(memberships.searchId, row.searchId), eq(memberships.role, "realtor"), isNull(memberships.removedAt)),
          )
          .orderBy(asc(memberships.createdAt)),
        row.role === "buyer" ? Promise.resolve([]) : getDb().select({ name: user.name, email: user.email })
          .from(memberships).innerJoin(user, eq(user.id, memberships.userId))
          .where(and(eq(memberships.searchId, row.searchId), eq(memberships.role, "buyer"), isNull(memberships.removedAt))),
      ]);
      const ids = recent.map((home) => home.id);
      const photoRows =
        ids.length === 0
          ? []
          : await getDb()
              .select({ id: photos.id, homeId: photos.homeId })
              .from(photos)
              .where(inArray(photos.homeId, ids))
              .orderBy(asc(photos.position));
      const cover = new Map<string, string>();
      for (const photo of photoRows) if (!cover.has(photo.homeId)) cover.set(photo.homeId, `/api/photos/${photo.id}`);
      const shown = recent.map((home) => {
        const source = home.source as Source;
        return {
          street: home.addressLine?.trim() || home.city || "",
          source,
          imageUrl: listingImageUrl({ source, imageUrl: home.imageUrl }, displayOff),
          photosHidden: listingPhotosHidden({ source, imageUrl: home.imageUrl, listingPhotoUrls: home.listingPhotoUrls }, displayOff),
          cover: cover.get(home.id) ?? null,
        };
      });
      return {
        searchId: row.searchId,
        name: row.name,
        role: row.role,
        homeCount,
        buyer: buyers[0] ?? null,
        onDeal: onDeal.has(row.searchId),
        sentIntentCount,
        home: shown.find((home) => home.imageUrl || home.cover) ?? shown[0] ?? null,
        realtors,
      };
    }),
  );
}
