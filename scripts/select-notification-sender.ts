// No election, dotenv, automatic enablement or provider call. Owner attestations
// are explicit; the script also checks DB-time leases before changing generation.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { z } from "zod";
import { transaction, type SqlConnection } from "./deal-schema-support.ts";

const selection = z.strictObject({ origin: z.string().url(), projectId: z.string().regex(/^prj_[A-Za-z0-9_-]+$/), expectedGeneration: z.int().min(0), writersDisabled: z.literal(true), usageReconciled: z.literal(true), drained: z.literal(true), clearPause: z.boolean().default(false) });
export async function selectNotificationSender(db: SqlConnection, input: unknown, apply = false) {
  const chosen = selection.parse(input);
  const origin = new URL(chosen.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash || ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) throw new Error("Sender must be a canonical production HTTPS origin");
  if (!apply) return { dryRun: true, origin: origin.origin, projectId: chosen.projectId, generation: chosen.expectedGeneration + 1, clearPause: chosen.clearPause };
  return transaction(db, async () => {
    await db.query("insert into notification_runtime (id) values (1) on conflict do nothing");
    const { rows } = await db.query<{ generation: number; active: boolean }>(`select generation, coalesce(lease_expires_at>clock_timestamp(),false) or coalesce(mail_lease_expires_at>clock_timestamp(),false) as active from notification_runtime where id=1 for update`);
    if (rows[0].generation !== chosen.expectedGeneration) throw new Error("Sender generation changed; review selection again");
    if (rows[0].active) throw new Error("Live runtime or mail lease; disable and drain before switching");
    const attempts = await db.query(`select 1 from notification_deliveries where state='claimed' and lease_expires_at>clock_timestamp()
      union all select 1 from mail_attempts where outcome='reserved' and reserved_at>clock_timestamp()-interval '330 seconds' limit 1`);
    if (attempts.rows.length) throw new Error("Live provider attempt; disable and drain before switching");
    await db.query(`update notification_runtime set sender_origin=$1,project_id=$2,generation=generation+1,lease_token=null,lease_expires_at=null,mail_lease_token=null,mail_lease_expires_at=null where id=1`, [origin.origin, chosen.projectId]);
    if (chosen.clearPause) await db.query("update notification_runtime set pause_reason=null,paused_until=null where id=1");
    return { selected: true, origin: origin.origin, projectId: chosen.projectId, generation: chosen.expectedGeneration + 1 };
  });
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const flags = ["--apply", "--writers-disabled", "--usage-reconciled", "--drained", "--clear-pause"];
  const values = new Map<string, string>(); const present = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (present.has(arg) || values.has(arg)) throw new Error("Duplicate sender-selection option");
    if (flags.includes(arg)) present.add(arg);
    else if (["--origin", "--project", "--generation"].includes(arg) && args[i + 1] && !args[i + 1].startsWith("--")) values.set(arg, args[++i]);
    else throw new Error("Unknown or incomplete sender-selection option");
  }
  if (!args.length) console.log("DRY RUN: no connection or writes. Supply --origin, --project, --generation, --writers-disabled, --usage-reconciled and --drained. Optional --clear-pause follows owner reconciliation. Add --apply only after owner approval.");
  else {
    const input = { origin: values.get("--origin"), projectId: values.get("--project"), expectedGeneration: Number(values.get("--generation")), writersDisabled: present.has("--writers-disabled"), usageReconciled: present.has("--usage-reconciled"), drained: present.has("--drained"), clearPause: present.has("--clear-pause") };
    // Validate every option before connecting, without printing a secret value.
    const preview = await selectNotificationSender(null as unknown as SqlConnection, input);
    if (!present.has("--apply")) console.log(preview);
    else {
      if (!process.env.DATABASE_URL) throw new Error("--apply requires explicit DATABASE_URL; no .env is loaded");
      const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
      await db.connect();
      try { console.log(await selectNotificationSender(db, input, true)); }
      finally { await db.end(); }
    }
  }
}
