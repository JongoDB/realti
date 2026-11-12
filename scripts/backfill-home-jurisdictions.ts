// Owner-only rollout step 6. No .env loading and no execution at import/startup/deploy.
// node --conditions=react-server --import tsx scripts/backfill-home-jurisdictions.ts [--apply] [--after UUID] [--limit 200]
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import * as schema from "../lib/db/schema";
import { backfillHomeJurisdictions } from "../lib/jurisdictions/backfill";
import { explicitDatabaseUrl, isMain } from "./jurisdiction-script";

export function backfillArguments(args: string[]) {
  let apply = false, after: string | undefined, limit = 200;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--after") { after = args[++index]; if (!after || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(after)) throw new Error("--after requires a UUID"); }
    else if (arg === "--limit") { const value = args[++index]; if (!value || !/^[1-9][0-9]*$/.test(value)) throw new Error("--limit requires a positive integer"); limit = Number(value); if (!Number.isSafeInteger(limit)) throw new Error("invalid limit"); }
    else throw new Error("Unknown backfill option");
  }
  return { apply, after, limit };
}
export async function runBackfill(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const options = backfillArguments(args);
  const pool = new Pool({ connectionString: explicitDatabaseUrl(env), max: 2, connectionTimeoutMillis: 5000, statement_timeout: 10000, query_timeout: 12000, options: "-c lock_timeout=2000" });
  const db = drizzle(pool, { schema });
  // Dedicated session holds the lock across independent row commits/HTTP, never a transaction.
  let lockClient: PoolClient | undefined;
  let stopped = false;
  const stop = () => { stopped = true; };
  process.on("SIGINT", stop);
  try {
    const result = await backfillHomeJurisdictions({ ...options, db, stopped: () => stopped,
      progress: (cursor, status) => console.log(JSON.stringify({ cursor, status })),
      lock: {
        acquire: async () => { lockClient = await pool.connect(); const { rows } = await lockClient.query("SELECT pg_try_advisory_lock(hashtext('rlt-35-backfill')) AS locked"); return rows[0].locked === true; },
        release: async () => { await lockClient?.query("SELECT pg_advisory_unlock(hashtext('rlt-35-backfill'))"); },
      },
    });
    console.log(JSON.stringify({ mode: options.apply ? "apply" : "dry-run", ...result, cursor: result.cursor ?? null }));
  } finally { process.off("SIGINT", stop); lockClient?.release(); await pool.end(); }
}
if (isMain(import.meta.url)) runBackfill(process.argv.slice(2)).catch(() => { console.error("Jurisdiction backfill stopped; resume from the last printed cursor or rerun from the beginning after cooldown. Check explicit DATABASE_URL and options. No private database errors are logged."); process.exitCode = 1; });
