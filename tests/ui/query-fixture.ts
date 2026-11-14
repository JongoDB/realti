import { randomUUID } from "node:crypto";
import { eq, ne } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { comments, homes, photos, session, votes } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { seedRichHousehold } from "./session";

export async function seedQueryHousehold(size: number) {
  const rich = await seedRichHousehold();
  const db = getDb();
  await db.delete(homes).where(ne(homes.id, rich.homes.dogwood));
  const [template] = await db.select().from(homes).where(eq(homes.id, rich.homes.dogwood));
  const now = Date.now();
  const lookup = { ...newLookup(now), status: "resolved" as const, resolvedAt: new Date(now).toISOString() };
  await db.update(homes).set({ jurisdictionAddressKey: addressKey(template), jurisdictionLookup: lookup }).where(eq(homes.id, template.id));
  const rows = [template, ...Array.from({ length: size - 1 }, (_, index) => ({
    ...template, id: randomUUID(), canonicalUrl: `https://example.com/query-home-${index}`,
    sourceUrl: `https://example.com/query-home-${index}`, sourceListingId: null,
    jurisdictionAddressKey: addressKey(template), jurisdictionLookup: lookup,
  }))];
  if (rows.length > 1) await db.insert(homes).values(rows.slice(1));
  await db.insert(photos).values(rows.flatMap(home => Array.from({ length: 8 }, (_, position) => ({
    homeId: home.id, position, uploadedByUserId: rich.users.partner,
    storageKey: `query-fixture/${home.id}/${position}`, contentType: "image/webp", byteSize: 1,
  }))));
  if (rows.length > 1) {
    await db.insert(votes).values(rows.slice(1).map(home => ({ homeId: home.id, userId: rich.users.buyer, vote: "yes", voterRole: "buyer" })));
    await db.insert(comments).values(rows.slice(1).map(home => ({ homeId: home.id, authorUserId: rich.users.partner, authorRole: "partner", body: "QUERY_PUBLIC_COMMENT" })));
  }
  // All measurements use the same one-hour-old, nonrenewing session age.
  await db.update(session).set({ createdAt: new Date(now - 3_600_000), updatedAt: new Date(now - 3_600_000) });
  return rich;
}
