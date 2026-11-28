// Owner-run listing site read switch (docs/specs/listing-feed.md § Pre-beta mitigations, RLT-82a-1).
// Preview: node --import tsx scripts/listing-site-control.ts zillow --read off --display off --reason "site asked"
// Apply:   DATABASE_URL="<explicit URL>" node --import tsx scripts/listing-site-control.ts zillow --read off --reason "site asked" --apply
// Takes effect on the next read: each read checks the switch before and after fetching.
import type { RulesConnection } from "../lib/state-rules/persistence";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";
import { isMain, targetClient } from "./state-pack-script";

const sites = ["zillow", "redfin", "realtor"] as const;
type Site = (typeof sites)[number];
export type SwitchRequest = { site: Site; read?: boolean; display?: boolean; reason: string | null; apply: boolean };

const usage = 'Usage: listing-site-control.ts <zillow|redfin|realtor> [--read on|off] [--display on|off] [--reason "<up to 200 characters>"] [--apply]';

export function parseSwitchArgs(args: readonly string[]): SwitchRequest {
  const [site, ...rest] = args;
  if (!sites.includes(site as Site)) throw new SchemaScriptError(usage);
  let read: boolean | undefined;
  let display: boolean | undefined;
  let reason: string | null = null;
  let apply = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--read" && read === undefined && (rest[i + 1] === "on" || rest[i + 1] === "off")) read = rest[++i] === "on";
    else if (arg === "--display" && display === undefined && (rest[i + 1] === "on" || rest[i + 1] === "off")) display = rest[++i] === "on";
    else if (arg === "--reason" && typeof rest[i + 1] === "string") reason = rest[++i]!.trim() || null;
    else throw new SchemaScriptError(usage);
  }
  if (read === undefined && display === undefined) throw new SchemaScriptError(usage);
  if (reason && reason.length > 200) throw new SchemaScriptError("The reason is limited to 200 characters");
  return { site: site as Site, ...(read === undefined ? {} : { read }), ...(display === undefined ? {} : { display }), reason, apply };
}

// Upserts the one row, changing only the switches given, bumping revision, and returns a summary
// with safe fields only. A new row starts with any switch not given turned off (the spec's default).
export async function setSiteSwitches(db: RulesConnection, request: Omit<SwitchRequest, "apply">) {
  const result = await db.query(
    `insert into listing_site_controls (site_key, read_enabled, display_enabled, reason, revision, updated_at)
       values ($1, coalesce($2::boolean, false), coalesce($3::boolean, false), $4, 1, now())
     on conflict (site_key) do update set read_enabled = coalesce($2::boolean, listing_site_controls.read_enabled),
       display_enabled = coalesce($3::boolean, listing_site_controls.display_enabled), reason = excluded.reason,
       revision = listing_site_controls.revision + 1, updated_at = now()
     returning site_key, read_enabled, display_enabled, revision`,
    [request.site, request.read ?? null, request.display ?? null, request.reason],
  );
  const row = result.rows[0] as { site_key: string; read_enabled: boolean; display_enabled: boolean; revision: number };
  return `${row.site_key} reads ${row.read_enabled ? "on" : "off"}, display ${row.display_enabled ? "on" : "off"} (revision ${row.revision})`;
}

// 82a-1's name, kept for its callers: sets reads only.
export function setSiteRead(db: RulesConnection, request: { site: Site; read: boolean; reason: string | null }) {
  return setSiteSwitches(db, request);
}

export async function siteControlCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const request = parseSwitchArgs(args);
  if (!request.apply) {
    const changes = [request.read === undefined ? null : `reads ${request.read ? "on" : "off"}`, request.display === undefined ? null : `display ${request.display ? "on" : "off"}`].filter(Boolean).join(", ");
    console.log(`DRY RUN: no connection or writes. Would set ${request.site} ${changes}${request.reason ? " with the given reason" : ""}. Add --apply to write.`);
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const client = targetClient(env.DATABASE_URL, "realti-rlt82-site-control")!;
  await client.connect();
  try { console.log(await setSiteSwitches(client, request)); } finally { await client.end(); }
}
if (isMain(import.meta.url)) siteControlCli(process.argv.slice(2)).catch(schemaScriptFailed);
