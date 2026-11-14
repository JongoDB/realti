// Owner reconciliation only. No dotenv, provider request or sender selection.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { transaction, type SqlConnection } from "./deal-schema-support.ts";

export async function clearNotificationPause(db: SqlConnection, apply = false) {
  const inspect = async () => {
    const { rows } = await db.query<{ pause_reason: string | null; paused_until: string | Date | null }>(
      `select pause_reason,paused_until from notification_runtime where id=1${apply ? " for update" : ""}`,
    );
    const current = rows[0];
    if (apply) await db.query("update notification_runtime set pause_reason=null,paused_until=null where id=1");
    return { ...(apply ? { cleared: true } : { dryRun: true }), reason: current?.pause_reason ?? null, expiry: current?.paused_until ?? null };
  };
  return apply ? transaction(db, inspect) : inspect();
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.some(a => a !== "--apply") || args.length > 1) throw new Error("Only --apply is supported");
  const apply = args.includes("--apply");
  if (!process.env.DATABASE_URL) {
    if (apply) throw new Error("--apply requires explicit DATABASE_URL; no .env is loaded");
    console.log("DRY RUN: no connection or writes. Set explicit DATABASE_URL to inspect the current reason and expiry. Add --apply only after owner reconciliation.");
  } else {
    const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
    await db.connect();
    try { console.log(await clearNotificationPause(db, apply)); }
    finally { await db.end(); }
  }
}
