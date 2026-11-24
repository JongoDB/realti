import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { randomUUID } from "node:crypto";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { requireMember, requireRenderMember } from "../authz";
import { getDb, type AppDatabase } from "../db/client";
import { homes } from "../db/schema";
import { lookupAddress, LookupInterrupted, LookupCoolingDown, type CensusOptions, type CensusResult } from "./census";
import { censusRetryAfter, persistCensusCooldown } from "./cooldown";
import { addressKey, emptyFacts, lookupEligible, newLookup, type Address } from "./model";

type StoredHome = typeof homes.$inferSelect;
export type Resolution = { status: "interrupted" | "skipped" | "raced" | "denied" | "pending" | "resolved" | "partial" | "no_match" | "ambiguous" | "unavailable" | "insufficient_address"; errorCode?: string | null; retryAfter?: string | null };
export function rawAddressCondition(address: Address): SQL {
  return sql`${homes.addressLine} is not distinct from ${address.addressLine} and ${homes.city} is not distinct from ${address.city} and ${homes.state} is not distinct from ${address.state} and ${homes.zip} is not distinct from ${address.zip}`;
}
function memberCondition(actor: string, search: string): SQL {
  return sql`exists (select 1 from memberships where user_id = ${actor} and search_id = ${search} and removed_at is null)`;
}
// Internal shared writer. Backfill holds its own advisory lock and passes rows directly;
// request callers use resolveHome's authorization guard plus the atomic membership fence.
export async function resolveStoredHome(db: AppDatabase, row: StoredHome, options: CensusOptions = {}, actor?: string): Promise<Resolution> {
  const now = options.now ?? Date.now;
  if (!lookupEligible(row, now())) return { status: "skipped" };
  const key = addressKey(row);
  const pending = { ...newLookup(now()), attemptId: randomUUID(), leaseUntil: new Date(now() + 10_000).toISOString() };
  const scope = and(sql`exists (select 1 from searches where id = ${row.searchId} and deletion_request_id is null)`, eq(homes.id, row.id), eq(homes.searchId, row.searchId), rawAddressCondition(row), actor ? memberCondition(actor, row.searchId) : undefined);
  const [claimed] = await db.transaction(async tx => {
    if (!await lockSearchFence(tx, actor ?? row.savedByUserId, row.searchId)) return [];
    return tx.update(homes).set({ ...emptyFacts, jurisdictionAddressKey: key, jurisdictionLookup: pending })
    .where(and(scope,
      sql`${homes.jurisdictionAddressKey} is not distinct from ${row.jurisdictionAddressKey}`,
      row.jurisdictionLookup === null ? sql`${homes.jurisdictionLookup} is null` : sql`${homes.jurisdictionLookup} = ${JSON.stringify(row.jurisdictionLookup)}::jsonb`,
    )).returning({ id: homes.id });
  });
  if (!claimed) return { status: "raced" };
  const start = now();
  let result: CensusResult;
  try { result = await lookupAddress(row, { ...options, beforeAttempt: async () => {
    const retryAfter = await censusRetryAfter(db, now());
    if (retryAfter) throw new LookupCoolingDown(retryAfter);
    const proceed = await options.beforeAttempt?.();
    // A throttle wait can overlap another request's 429.
    const refreshed = await censusRetryAfter(db, now());
    if (refreshed) throw new LookupCoolingDown(refreshed);
    if (!await searchAvailable(db, row.searchId)) return false;
    return proceed;
  } }); }
  catch (error) {
    if (error instanceof LookupCoolingDown) {
      result = { facts: { ...emptyFacts }, lookup: { ...newLookup(start), status: "unavailable", errorCode: "http_429", retryAfter: error.retryAfter } };
    } else if (error instanceof LookupInterrupted) {
      await db.transaction(async tx => {
        if (!await lockSearchFence(tx, actor ?? row.savedByUserId, row.searchId)) return;
        await tx.update(homes).set({ ...emptyFacts, jurisdictionAddressKey: null, jurisdictionLookup: null })
          .where(and(scope, sql`${homes.jurisdictionLookup}->>'attemptId' = ${pending.attemptId}`));
      });
      return { status: "interrupted" };
    } else throw error;
  }
  // Record client throttling even when the home was edited/deleted during HTTP.
  if (result.lookup.errorCode === "http_429" && result.lookup.retryAfter) await persistCensusCooldown(db, result.lookup.retryAfter);
  const [written] = await db.transaction(async tx => {
    if (!await lockSearchFence(tx, actor ?? row.savedByUserId, row.searchId)) return [];
    return tx.update(homes).set({ ...result.facts, jurisdictionLookup: result.lookup })
    .where(and(scope, eq(homes.jurisdictionAddressKey, key), sql`${homes.jurisdictionLookup}->>'attemptId' = ${pending.attemptId}`))
    .returning({ id: homes.id });
  });
  const status = written ? result.lookup.status : "raced";
  // Only the explicitly permitted fields; never serialize an exception/URL/address/key.
  console.info(JSON.stringify({ homeId: row.id, status, elapsedMs: Math.max(0, now() - start), errorCode: result.lookup.errorCode }));
  return { status, errorCode: result.lookup.errorCode, retryAfter: result.lookup.retryAfter };
}
export async function resolveHome(actor: string | null, searchId: string, homeId: string, options: CensusOptions & { mode?: "render" } = {}): Promise<Resolution> {
  const access = await (options.mode === "render" ? requireRenderMember : requireMember)(actor, searchId);
  if (!access.ok || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(homeId)) return { status: "denied" };
  const db = getDb();
  const [row] = await db.select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
  if (!row) return { status: "denied" };
  // Render memoization covers the read path only. A repair still checks current authority
  // before writing, in addition to the membership fences on claim and completion.
  if (options.mode === "render" && lookupEligible(row, (options.now ?? Date.now)())) {
    const fresh = await requireMember(actor, searchId);
    if (!fresh.ok) return { status: "denied" };
  }
  return resolveStoredHome(db, row, options, access.userId);
}
export function scheduleHomeResolution(
  schedule: (callback: () => Promise<void>) => void,
  actor: string, searchId: string, homeId: string, options: CensusOptions = {},
  afterResolution?: (homeId: string, result: Resolution) => Promise<void>,
) {
  schedule(async () => {
    try {
      const result = await resolveHome(actor, searchId, homeId, options);
      await afterResolution?.(homeId, result);
    } catch { console.info(JSON.stringify({ homeId, status: "unavailable", elapsedMs: 0, errorCode: "internal" })); }
  });
}

export function scheduleHomeResolutions(
  schedule: (callback: () => Promise<void>) => void,
  actor: string, searchId: string, homeIds: readonly string[], options: CensusOptions = {},
) {
  if (!homeIds.length) return;
  schedule(async () => {
    for (const homeId of homeIds) {
      try {
        const result = await resolveHome(actor, searchId, homeId, options);
        if (result.errorCode === "http_429") break;
      } catch { console.info(JSON.stringify({ homeId, status: "unavailable", elapsedMs: 0, errorCode: "internal" })); }
    }
  });
}
