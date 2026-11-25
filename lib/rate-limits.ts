import { createHmac, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "./db/client";
import { getEnv } from "./env-runtime";
import { listingReadLimits, magicLinkRequestLimit, signInCodeRequestLimit } from "./limits";
import { logEvent } from "./log";

type LimitCode = "auth_rate" | "email_rate" | "listing_read_rate" | "limit_unavailable";
export type LimitFailure = { [Code in LimitCode]: {
  ok: false;
  code: Code;
  retryAfter?: number;
} }[LimitCode];
export type ListingLimitFailure = Extract<LimitFailure, { code: "listing_read_rate" | "limit_unavailable" }>;
export type LimitScope = "magic_link_request" | "sign_in_code" | "listing_read";
type Decision = { allowed: boolean; retryAfter: number | null };

export class LimitStorageError extends Error {
  readonly code = "limit_unavailable";
  constructor(cause: unknown) { super("limit_unavailable", { cause }); this.name = "LimitStorageError"; }
}

function digest(secret: string, domain: string, value: string) {
  return createHmac("sha256", secret).update(domain).update("\0").update(value).digest("hex");
}

// Cleanup commits before admission acquires an advisory lock. Otherwise a deletion
// crossing expiry could hold the row while waiting for its consumer's advisory lock.
// Stable statement cutoffs allow indexes to bound each deletion.
async function prune(tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0]) {
  await tx.execute(sql`delete from auth_rate_limits where expires_at <= statement_timestamp()`);
  await tx.execute(sql`delete from request_limit_events where scope in ('magic_link_request','sign_in_code')
    and created_at <= statement_timestamp() - interval '1 hour'`);
  await tx.execute(sql`delete from request_limit_events where scope = 'listing_read'
    and created_at <= statement_timestamp() - interval '24 hours'`);
}

// Instances coordinate only through Postgres; neither path caches admission.
export function createLimitStore(database: AppDatabase, secret: string) {
  async function bounded(run: Parameters<AppDatabase["transaction"]>[0]) {
    return database.transaction(async tx => {
      await tx.execute(sql`set local lock_timeout='2s'`);
      await tx.execute(sql`set local statement_timeout='5s'`);
      return run(tx);
    });
  }
  async function transaction<T>(run: Parameters<AppDatabase["transaction"]>[0]): Promise<T> {
    try {
      await bounded(prune);
      return await bounded(run) as T;
    }
    catch (error) { throw new LimitStorageError(error); }
  }
  return {
    async consume(key: string, rule: { window: number; max: number }): Promise<Decision> {
      // The complete Better Auth key is normalized upstream. Never pass it to SQL.
      const keyHash = digest(secret, "auth-http-limit:v1", key);
      return transaction<Decision>(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`auth-http-limit:${keyHash}`},0))`);
        const rows = await tx.execute(sql`select count, expires_at > clock_timestamp() as active,
          greatest(1,ceil(extract(epoch from expires_at-clock_timestamp())))::int as retry
          from auth_rate_limits where key_hash=${keyHash}`);
        const row = rows.rows[0];
        if (row?.active && Number(row.count) >= rule.max) return { allowed: false, retryAfter: Number(row.retry) };
        await tx.execute(sql`insert into auth_rate_limits (key_hash,count,last_accepted_at,expires_at)
          values (${keyHash},1,clock_timestamp(),clock_timestamp()+${rule.window}*interval '1 second')
          on conflict (key_hash) do update set count=case when auth_rate_limits.expires_at<=clock_timestamp()
            then 1 else auth_rate_limits.count+1 end,
            last_accepted_at=clock_timestamp(),expires_at=clock_timestamp()+${rule.window}*interval '1 second'`);
        return { allowed: true, retryAfter: null };
      });
    },
    async reserve(scope: LimitScope, subject: string): Promise<Decision> {
      const subjectKey = scope === "listing_read" ? subject : digest(secret, `auth-${scope}:v1`, subject.trim().toLowerCase());
      const quotas = scope === "listing_read"
        ? listingReadLimits
        : [scope === "magic_link_request" ? magicLinkRequestLimit : signInCodeRequestLimit];
      return transaction<Decision>(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`request-limit:${scope}:${subjectKey}`},0))`);
        // Read the clock after lock acquisition, including time spent waiting.
        const clock = await tx.execute(sql`select clock_timestamp() as now`);
        const now = new Date(clock.rows[0].now as string | Date).toISOString();
        let retryAfter = 0;
        for (const quota of quotas) {
          const events = await tx.execute(sql`select greatest(1,ceil(extract(epoch from
              created_at+${quota.window}*interval '1 second'-${now}::timestamptz)))::int as retry
            from request_limit_events where scope=${scope} and subject_key=${subjectKey}
              and created_at > ${now}::timestamptz-${quota.window}*interval '1 second'
            order by created_at asc`);
          if (events.rows.length >= quota.max) retryAfter = Math.max(retryAfter,
            Number(events.rows[events.rows.length-quota.max].retry));
        }
        if (retryAfter) return { allowed: false, retryAfter };
        await tx.execute(sql`insert into request_limit_events (id,scope,subject_key,created_at)
          values (${randomUUID()},${scope},${subjectKey},${now}::timestamptz)`);
        return { allowed: true, retryAfter: null };
      });
    },
  };
}

export async function reserveListingRead(actorId: string): Promise<{ ok: true } | ListingLimitFailure> {
  try {
    const result = await createLimitStore(getDb(), getEnv().AUTH_SECRET).reserve("listing_read", actorId);
    return result.allowed ? { ok: true } : { ok: false, code: "listing_read_rate", retryAfter: result.retryAfter! };
  } catch (error) {
    if (!(error instanceof LimitStorageError)) throw error;
    await logEvent({ event: "limit.failed", msg: "", level: "error", code: error.code, error });
    return { ok: false, code: "limit_unavailable" };
  }
}
