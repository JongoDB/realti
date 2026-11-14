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
    const { rows } = await db.query<{ exists: boolean }>(
      `select (hash_key_checks ? $1) as exists from notification_runtime where id=1${apply ? " for update" : ""}`, [version],
    );
    if (apply) await db.query("update notification_runtime set hash_key_checks=hash_key_checks-$1 where id=1", [version]);
    return { version, exists: rows[0]?.exists ?? false };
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
  if (!version) {
    if (apply) throw new Error("--apply requires --version and explicit DATABASE_URL");
    console.log("DRY RUN: no connection or writes. Supply --version and explicit DATABASE_URL to inspect; add --apply only after reconciling keys and draining writers.");
  } else {
    checkVersion(version);
    if (!process.env.DATABASE_URL) {
      if (apply) throw new Error("--apply requires explicit DATABASE_URL; no .env is loaded");
      // Null means not inspected: no database connection was requested.
      console.log(JSON.stringify({ version, exists: null }));
    } else {
      const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
      await db.connect();
      try { console.log(JSON.stringify(await resetNotificationKeyCheck(db, version, apply))); }
      finally { await db.end(); }
    }
  }
}
