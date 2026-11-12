import { eq, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { censusCooldown } from "../db/schema";

const key = "geocoder";
export async function censusRetryAfter(db: AppDatabase, now: number): Promise<string | null> {
  const [row] = await db.select().from(censusCooldown).where(eq(censusCooldown.key, key));
  return row && row.retryAfter.getTime() > now ? row.retryAfter.toISOString() : null;
}
export async function persistCensusCooldown(db: AppDatabase, retryAfter: string) {
  await db.insert(censusCooldown).values({ key, retryAfter: new Date(retryAfter) }).onConflictDoUpdate({
    target: censusCooldown.key,
    set: { retryAfter: sql`greatest(${censusCooldown.retryAfter}, excluded.retry_after)` },
  });
}
