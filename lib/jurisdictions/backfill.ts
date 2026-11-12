import { asc, desc, gt, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { homes } from "../db/schema";
import type { CensusOptions } from "./census";
import { lookupEligible } from "./model";
import { resolveStoredHome } from "./resolve-home";

type BackfillOptions = CensusOptions & {
  db: AppDatabase; apply?: boolean; after?: string; limit?: number;
  lock: { acquire: () => Promise<boolean>; release: () => Promise<void> };
  stopped?: () => boolean;
  progress?: (cursor: string, status: string) => void;
};
export async function backfillHomeJurisdictions(options: BackfillOptions) {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const limit = options.limit ?? 200;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("limit must be a positive integer");
  if (options.after && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(options.after)) throw new Error("invalid cursor");
  const result = { eligible: 0, maximumRequests: 0, cursor: options.after, counts: {} as Record<string, number>, retryAfter: null as string | null, stopped: null as string | null };
  let cursor = options.after;
  let processed = 0, failures = 0;
  let lastAttempt: number | null = null;
  const acquired = options.apply ? await options.lock.acquire() : false;
  if (options.apply && !acquired) throw new Error("jurisdiction backfill already running");
  try {
    if (options.apply) {
      // A stopped run's Retry-After applies to the client, including forward cursors.
      const [cooling] = await options.db.select({ retryAfter: sql<string>`${homes.jurisdictionLookup}->>'retryAfter'` }).from(homes)
        .where(sql`${homes.jurisdictionLookup}->>'errorCode' = 'http_429' and ${homes.jurisdictionLookup}->>'retryAfter' > ${new Date(now()).toISOString()}`)
        .orderBy(desc(sql`${homes.jurisdictionLookup}->>'retryAfter'`)).limit(1);
      if (cooling) { result.stopped = "http_429"; result.retryAfter = cooling.retryAfter; return result; }
    }
    while (true) {
      const rows = await options.db.select().from(homes).where(cursor ? gt(homes.id, cursor) : undefined).orderBy(asc(homes.id)).limit(50);
      if (!rows.length) break;
      for (const row of rows) {
        if (options.apply && (options.stopped?.() || processed >= limit)) { result.stopped = options.stopped?.() ? "signal" : "limit"; return result; }
        cursor = row.id;
        if (!lookupEligible(row, now())) {
          result.counts.skipped = (result.counts.skipped ?? 0) + 1;
          result.cursor = row.id;
          continue;
        }
        result.eligible++;
        result.maximumRequests += 2;
        if (!options.apply) continue;
        let attempts = 0;
        const resolution = await resolveStoredHome(options.db, row, { ...options, beforeAttempt: async () => {
          if (options.stopped?.()) return false;
          if (lastAttempt !== null) await sleep(Math.max(0, lastAttempt + 1000 - now()));
          if (options.stopped?.()) return false;
          attempts++;
          lastAttempt = now();
        } });
        if (resolution.status === "interrupted") { result.stopped = "signal"; return result; }
        processed++;
        result.counts[resolution.status] = (result.counts[resolution.status] ?? 0) + 1;
        result.cursor = row.id;
        options.progress?.(row.id, resolution.status);
        const transient = (/^(transport|timeout|http_5[0-9]{2})$/.test(resolution.errorCode ?? ""));
        if (attempts > 0) failures = transient ? failures + 1 : 0;
        if (resolution.errorCode === "http_429" || failures >= 3) {
          result.retryAfter = resolution.retryAfter ?? null;
          result.stopped = resolution.errorCode === "http_429" ? "http_429" : "three_transient_failures";
          return result;
        }
      }
    }
    return result;
  } finally { if (acquired) await options.lock.release(); }
}
