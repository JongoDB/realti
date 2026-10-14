import { and, eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes, memberships } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import "./session";

// Extra seed and lookups for tests/ui/add-home.spec.ts. Importing ./session first points the
// database client at the dev server's PGlite socket.

async function buyerOf(searchId: string) {
  const [row] = await getDb()
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.searchId, searchId), eq(memberships.role, "buyer")));
  if (!row) throw new Error("no buyer");
  return row.userId;
}

// A home saved from a listing link, with older facts and image (its one-photo gallery) than the
// listing page now has, so Read this listing again has something to change.
export async function seedListedHome(searchId: string, url: string, imageUrl: string) {
  const saved = await saveHome(await buyerOf(searchId), searchId, {
    url,
    imageUrl,
    photoUrls: [imageUrl],
    facts: {
      addressLine: "2210 Brantley Rd",
      city: "China Grove",
      state: "NC",
      zip: "28023",
      priceCents: 45_000_000,
      beds: 3,
      baths: 2,
      status: "pending",
      summary: "Ranch on a quiet road.",
      traits: { stories: 1 },
    },
  });
  if (!saved.ok) throw new Error(saved.code);
  return saved.homeId;
}

export async function homesIn(searchId: string) {
  return getDb().select().from(homes).where(eq(homes.searchId, searchId));
}

export async function homeById(homeId: string) {
  const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
  return row ?? null;
}
