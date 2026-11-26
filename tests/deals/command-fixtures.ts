import { getDb } from "../../lib/db/client";
import { homes, memberships, searches } from "../../lib/db/schema";
import { insertUser } from "../helpers/db";

export async function commandFixture() {
  const db = getDb();
  // Some race suites bind getDb() to one reserved PostgreSQL connection.
  // Seed in order so this fixture never queues overlapping queries on it.
  const people: Record<string, string> = {};
  for (const role of ["buyer", "partner", "family", "agent", "lender", "title", "attorney", "inspector", "insurance", "other"]) {
    people[role] = (await insertUser(`${role}@example.com`)).id;
  }
  const [search] = await db.insert(searches).values({ ownerUserId: people.buyer, name: "Home", createdAt: new Date("2025-01-02T03:04:05Z") }).returning();
  await db.insert(memberships).values(["buyer", "partner", "family", "agent"].map(role => ({ searchId: search.id, userId: people[role], role: role === "agent" ? "realtor" : role })));
  const [home] = await db.insert(homes).values({ searchId: search.id, source: "other", sourceUrl: "https://example.com/home", canonicalUrl: "https://example.com/home", savedByUserId: people.buyer, addressLine: "1 Main St", city: "Philadelphia", state: "PA", zip: "19107" }).returning();
  return { db, people, search, home };
}
