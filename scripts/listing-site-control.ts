// Owner-run listing site read switch (docs/specs/listing-feed.md § Pre-beta mitigations, RLT-82a-1).
// Preview: node --import tsx scripts/listing-site-control.ts zillow --read off --reason "site asked"
// Apply:   DATABASE_URL="<explicit URL>" node --import tsx scripts/listing-site-control.ts zillow --read off --reason "site asked" --apply
// Takes effect on the next read: each read checks the switch before and after fetching.
import type { RulesConnection } from "../lib/state-rules/persistence";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";
import { isMain, targetClient } from "./state-pack-script";

const sites = ["zillow", "redfin", "realtor"] as const;
type Site = (typeof sites)[number];
export type SwitchRequest = { site: Site; read: boolean; reason: string | null; apply: boolean };

const usage = 'Usage: listing-site-control.ts <zillow|redfin|realtor> --read on|off [--reason "<up to 200 characters>"] [--apply]';

export function parseSwitchArgs(args: readonly string[]): SwitchRequest {
  const [site, ...rest] = args;
  if (!sites.includes(site as Site)) throw new SchemaScriptError(usage);
  let read: boolean | undefined;
  let reason: string | null = null;
  let apply = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--read" && (rest[i + 1] === "on" || rest[i + 1] === "off")) read = rest[++i] === "on";
    else if (arg === "--reason" && typeof rest[i + 1] === "string") reason = rest[++i]!.trim() || null;
    else throw new SchemaScriptError(usage);
  }
  if (read === undefined) throw new SchemaScriptError(usage);
  if (reason && reason.length > 200) throw new SchemaScriptError("The reason is limited to 200 characters");
  return { site: site as Site, read, reason, apply };
}

// Upserts the one row, bumping revision, and returns a summary with safe fields only.
export async function setSiteRead(db: RulesConnection, request: Omit<SwitchRequest, "apply">) {
  const result = await db.query(
    `insert into listing_site_controls (site_key, read_enabled, display_enabled, reason, revision, updated_at)
       values ($1, $2, true, $3, 1, now())
     on conflict (site_key) do update set read_enabled = excluded.read_enabled, reason = excluded.reason,
       revision = listing_site_controls.revision + 1, updated_at = now()
     returning site_key, read_enabled, revision`,
    [request.site, request.read, request.reason],
  );
  const row = result.rows[0] as { site_key: string; read_enabled: boolean; revision: number };
  return `${row.site_key} reads ${row.read_enabled ? "on" : "off"} (revision ${row.revision})`;
}

export async function siteControlCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const request = parseSwitchArgs(args);
  if (!request.apply) {
    console.log(`DRY RUN: no connection or writes. Would set ${request.site} reads ${request.read ? "on" : "off"}${request.reason ? " with the given reason" : ""}. Add --apply to write.`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt82-site-control")!;
  await client.connect();
  try { console.log(await setSiteRead(client, request)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) siteControlCli(process.argv.slice(2)).catch(schemaScriptFailed);
