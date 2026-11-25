// Owner step AFTER private restore. Uses production stages, no alternate delete.
import { readFile, stat } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../lib/db/schema";
import { countQuarantinedRequests } from "../lib/data-rights/operations";
import { erasureStages } from "../lib/data-rights/erasure";
import { parseDeletionLedger, replayDeletionLedger } from "../lib/data-rights/ledger";
import { isMain, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export async function replayErasuresCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const input = args.find(arg => arg.startsWith("--input="))?.slice(8);
  if (args.some(arg => arg !== "--apply" && !arg.startsWith("--input=")) || new Set(args.map(arg => arg.split("=")[0])).size !== args.length)
    throw new SchemaScriptError("Usage: replay-search-erasures.ts [--apply --input=<preserved ledger>]");
  if (!args.includes("--apply")) {
    console.log("DRY RUN: no connection or writes. Preserve the pre-restore ledger outside Neon. Restore privately with traffic, workers, mail and AI disabled. Owner configures runtime for this target, then --apply replays the same bounded worker. Reconcile retained copies and clear restored sessions/invitations before traffic returns. Missing ledger means traffic stays off.");
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  if (!input) throw new SchemaScriptError("--apply requires --input=<preserved ledger>");
  if ((await stat(input)).size > 4 * 1024 * 1024) throw new SchemaScriptError("Deletion ledger rejected; stop for owner review");
  const ledger = await readFile(input, "utf8");
  parseDeletionLedger(ledger);
  const client = targetClient(env.DATABASE_URL, "realti-rlt140-restore-replay")!;
  await client.connect();
  try {
    const selected = await client.query<{ worker_origin: string; project_id: string }>("select worker_origin,project_id from data_rights_runtime where id=1");
    if (!selected.rows[0]?.worker_origin || !selected.rows[0]?.project_id) throw new SchemaScriptError("Owner must configure the restored runtime before replay");
    const outcome = await replayDeletionLedger({ db: drizzle(client, { schema }), ledger, authority: { origin: selected.rows[0].worker_origin, projectId: selected.rows[0].project_id } });
    const quarantined = await countQuarantinedRequests(client);
    console.log(`Replay summary: ${outcome.erased} database targets erased; quarantined: ${quarantined}.`);
    if (quarantined>0) console.log([
      "Inventory quarantine repair (manual owner steps):",
      "1. Inspect quarantined requests:",
      "select id, stage, search_id_snapshot from data_deletion_requests where last_error='inventory' and state in ('pending','erasing');",
      "2. Repair the cause: unknown stage, searches.deletion_request_id not pointing to the request, or unregistered table rows.",
      "Unknown stage only: restart from the first erasure stage and clear its cursor while retaining inventory:",
      `update data_deletion_requests set stage='${erasureStages[0].name}', cursor=null where id=$1 and last_error='inventory';`,
      "Never change stage without clearing cursor in the same update.",
      "3. After repairing the cause, clear the inventory error for one inspected request:",
      "update data_deletion_requests set last_error=null where id=$1 and last_error='inventory';",
      "Bind $1 to exactly one inspected request. These SQL statements are printed only; replay does not execute them.",
      "psql 16+: omit the final semicolon, then use \\bind <id> followed by \\g; or replace $1 with the inspected request's quoted ID.",
      "4. Rerun the same command with the same ledger.",
    ].join("\n"));
    if (outcome.code !== "ok" || quarantined>0) throw new SchemaScriptError("Replay unfinished; keep traffic disabled. Rerun the same command with the same ledger after owner review.");
    console.log(`Replay verified: ${outcome.erased} database targets erased; pending deadlines remain fenced. External cleanup and backup reconciliation remain required.`);
  } finally { await client.end(); }
}
if (isMain(import.meta.url)) replayErasuresCli(process.argv.slice(2)).catch(schemaScriptFailed);
