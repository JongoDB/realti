import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { addComment } from "../../lib/homes/collaborate";
import { memberships, offerIntentEvents, offerIntents, photos } from "../../lib/db/schema";

// Extra seeding for the home detail specs, on top of seedRichHousehold() (tests/ui/session.ts).

// Ready photo rows, as completePhoto leaves them, without bytes. Specs serve /api/photos/<id> from a
// local file, so nothing reads the blob store. Returns the ids in position order, from position `from`.
export async function seedPhotos(homeId: string, uploaderId: string, count: number, from = 0) {
  const ids = Array.from({ length: count }, () => randomUUID());
  await getDb()
    .insert(photos)
    .values(
      ids.map((id, position) => ({
        id,
        homeId,
        storageKey: `homes/${homeId}/${id}`,
        contentType: "image/webp",
        byteSize: 1024,
        position: from + position,
        uploadedByUserId: uploaderId,
      })),
    );
  return ids;
}

// Drops a home's offer requests, so the buyer sees the "Ready to make a move?" card the mockup
// draws on Dogwood (the rich seed sent a request on it).
export async function clearOffers(homeId: string) {
  const rows = await getDb().select({ id: offerIntents.id }).from(offerIntents).where(eq(offerIntents.homeId, homeId));
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return;
  await getDb().delete(offerIntentEvents).where(inArray(offerIntentEvents.offerIntentId, ids));
  await getDb().delete(offerIntents).where(inArray(offerIntents.id, ids));
}

// Uses up a member's comment allowance (30 an hour), so their next comment fails with comment_rate.
export async function fillCommentAllowance(authorId: string, searchId: string, homeId: string) {
  for (let index = 0; index < 30; index += 1) {
    const added = await addComment(authorId, searchId, homeId, `Earlier comment ${index + 1}`);
    if (!added.ok) return;
  }
}

// Takes the realtor out of the search, as for a household that hasn't invited one yet.
export async function removeRealtor(searchId: string, realtorId: string) {
  await getDb()
    .update(memberships)
    .set({ removedAt: new Date() })
    .where(and(eq(memberships.searchId, searchId), eq(memberships.userId, realtorId)));
}
