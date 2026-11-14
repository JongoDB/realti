// Owner recovery after reconciling keyrings across drained writers. No dotenv.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { transaction, type SqlConnection } from "./deal-schema-support.ts";

function checkVersion(version: string) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(version)) throw new Error("Invalid mail key version");
}
export async function resetNotificationKeyCheck(db: SqlConnection, version: string, apply = false) {
  checkVersion(version);
  const inspect = async () => {
    // Never select the check value, even for owner output.
    const { rows } = await db.query<{ exists: boolean; mail_lease_active?: boolean }>(
      `select (hash_key_checks ? $1) as exists${apply ? ", (mail_lease_expires_at > clock_timestamp()) as mail_lease_active" : ""} from notification_runtime where id=1${apply ? " for update" : ""}`, [version],
    );
    if (apply) {
      if (rows[0]?.mail_lease_active) throw new Error("Drain the active mail lease before resetting a key check");
      // Hold the runtime row lock while checking all reservations, including
      // stale ones and other key versions: their delivery can still be uncertain.
      const { rows: attempts } = await db.query<{ reserved: boolean }>(
        "select exists(select 1 from mail_attempts where outcome='reserved') as reserved",
      );
      if (attempts[0]?.reserved) throw new Error("Reconcile reserved mail attempts before resetting a key check");
      await db.query("update notification_runtime set hash_key_checks=hash_key_checks-$1 where id=1", [version]);
    }
    return { version, exists: rows[0]?.exists ?? false, ...(apply ? { reset: true } : { dryRun: true }) };
  };
  return apply ? transaction(db, inspect) : inspect();
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  let version: string | undefined; let apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--apply" && !apply) apply = true;
    else if (args[i] === "--version" && version === undefined && args[i + 1] && !args[i + 1].startsWith("--")) version = args[++i];
    else throw new Error("Use --version <version> and optional --apply");
  }
  if (!version && apply) throw new Error("--apply requires --version and explicit DATABASE_URL");
  if (version) checkVersion(version);
  let db: Client | null = null;
  if (process.env.DATABASE_URL) {
    try {
      // Parse pg's effective host/database, including socket/query overrides,
      // without printing its connection string, user, password or Client object.
      db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
    } catch {
      throw new Error("DATABASE_URL must be a valid PostgreSQL connection string");
    }
  }
  if (apply && !db) throw new Error("--apply requires explicit DATABASE_URL; no .env is loaded");
  console.log(db
    ? `Target host: ${JSON.stringify(db.host)}; database: ${JSON.stringify(db.database)}`
    : "Target host: <not set>; database: <not set> (DATABASE_URL is not set)");
  if (!version) {
    console.log("DRY RUN: no connection or writes. Supply --version and explicit DATABASE_URL to inspect; add --apply only after reconciling keys and draining writers.");
    console.log(JSON.stringify({ dryRun: true }));
  } else {
    if (!db) {
      // Null means not inspected: no database connection was requested.
      console.log(JSON.stringify({ version, exists: null, dryRun: true }));
    } else {
      await db.connect();
      try { console.log(JSON.stringify(await resetNotificationKeyCheck(db, version, apply))); }
      finally { await db.end(); }
    }
  }
}
