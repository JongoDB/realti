// Owner step BEFORE restore. Default preview opens no connection or file.
import { open } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../lib/db/schema";
import { countQuarantinedRequests } from "../lib/data-rights/operations";
import { exportDeletionLedger } from "../lib/data-rights/ledger";
import { isMain, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

export async function exportLedgerCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const output = args.find(arg => arg.startsWith("--output="))?.slice(9);
  if (args.some(arg => arg !== "--apply" && !arg.startsWith("--output=")) || new Set(args.map(arg => arg.split("=")[0])).size !== args.length)
    throw new SchemaScriptError("Usage: export-deletion-ledger.ts [--apply --output=<new private file>]");
  if (!args.includes("--apply")) {
    console.log("DRY RUN: no connection or writes. Before restore: disable traffic and workers; export the current ledger outside Neon; preserve this private file. After restore, replay before traffic returns. No copied content is exported.");
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  if (!output) throw new SchemaScriptError("--apply requires --output=<new private file>");
  const client = targetClient(env.DATABASE_URL, "realti-rlt140-ledger-export")!;
  await client.connect();
  try {
    const ledger = await exportDeletionLedger(drizzle(client, { schema }));
    const quarantined = await countQuarantinedRequests(client);
    const file = await open(output, "wx", 0o600);
    try { await file.writeFile(JSON.stringify(ledger) + "\n"); await file.sync(); } finally { await file.close(); }
    console.log(`Deletion ledger preserved: ${ledger.records.length} records; quarantined: ${quarantined}. Keep traffic disabled through restore and replay verification.`);
  } finally { await client.end(); }
}
if (isMain(import.meta.url)) exportLedgerCli(process.argv.slice(2)).catch(schemaScriptFailed);
