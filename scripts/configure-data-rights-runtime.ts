// Explicit owner selection only. Deploy/rehearse before enabling TRUST flags.
import type { RulesConnection } from "../lib/state-rules/persistence";
import { isMain, targetClient } from "./state-pack-script";
import { SchemaScriptError, schemaScriptFailed } from "./schema-script-errors";

type Selection = { origin: string; projectId: string; generation: number; verifiedPlan: string; restoreWindowHours: number; checkedAt: Date };
function validate(selection: Selection) {
  let origin: URL;
  try { origin = new URL(selection.origin); } catch { throw new SchemaScriptError("Invalid worker selection; stop for owner review"); }
  if (origin.protocol !== "https:" || origin.origin !== selection.origin || !/^[\w-]{1,128}$/.test(selection.projectId ?? "")
    || !Number.isSafeInteger(selection.generation) || selection.generation < 1
    || !/^[\w -]{1,40}$/.test(selection.verifiedPlan ?? "") || !Number.isInteger(selection.restoreWindowHours)
    || selection.restoreWindowHours < 0 || selection.restoreWindowHours > 840 || !Number.isFinite(selection.checkedAt.getTime()))
    throw new SchemaScriptError("Invalid worker selection; stop for owner review");
}
export async function configureDataRightsRuntime(db: RulesConnection, selection: Selection) {
  validate(selection);
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    await db.query("SELECT pg_advisory_xact_lock(140,21)");
    const current = await db.query<{ generation: number }>("select generation from data_rights_runtime where id=1 for update");
    if (current.rows[0] && current.rows[0].generation >= selection.generation) throw new SchemaScriptError("Worker generation must increase; stop for owner review");
    await db.query(`insert into data_rights_runtime (id,worker_origin,project_id,generation,verified_plan,restore_window_hours,retention_checked_at)
      values (1,$1,$2,$3,$4,$5,$6) on conflict (id) do update set worker_origin=excluded.worker_origin,project_id=excluded.project_id,
      generation=excluded.generation,verified_plan=excluded.verified_plan,restore_window_hours=excluded.restore_window_hours,
      retention_checked_at=excluded.retention_checked_at,lease_token=null,lease_expires_at=null,
      replay_ledger_hash=null,replay_cursor=null,replay_generation=null`,
    [selection.origin,selection.projectId,selection.generation,selection.verifiedPlan,selection.restoreWindowHours,selection.checkedAt]);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
}
export async function configureRuntimeCli(args: string[], env: Readonly<Record<string, string | undefined>> = process.env) {
  const allowed = ["origin","project","generation","verified-plan","restore-window-hours","checked-at"];
  const values: Record<string,string> = {};
  for (const arg of args) {
    if (arg === "--apply") continue;
    const match = /^--([^=]+)=(.+)$/.exec(arg);
    if (!match || !allowed.includes(match[1]) || values[match[1]]) throw new SchemaScriptError("Usage: configure-data-rights-runtime.ts [--apply] --origin= --project= --generation= --verified-plan= --restore-window-hours= --checked-at=");
    values[match[1]] = match[2];
  }
  if (!args.includes("--apply")) {
    console.log("DRY RUN: no connection or writes. Owner order: apply 0020; apply 0021; set CRON_SECRET; deploy both apps and retire old URLs; rehearse worker/export/replay locally; verify private storage, retention and every backup copy; select production origin/project and increasing generation here; then enable TRUST flags. Runtime is never elected by preview/local/cron. Before EVERY actual restore, increase generation here to reset replay progress, then replay the preserved exact ledger. No settings are changed by this preview.");
    return;
  }
  if (!env.DATABASE_URL?.trim()) throw new SchemaScriptError("--apply requires an explicit DATABASE_URL; no .env is loaded");
  const selection: Selection = { origin: values.origin,projectId: values.project,generation: Number(values.generation),verifiedPlan: values["verified-plan"],
    restoreWindowHours: Number(values["restore-window-hours"]),checkedAt: new Date(values["checked-at"]) };
  validate(selection);
  const client = targetClient(env.DATABASE_URL, "realti-rlt140-runtime-selection")!;
  await client.connect();
  try { await configureDataRightsRuntime(client,selection); console.log("Worker selection recorded; deployment, rehearsal and enablement remain separate owner steps."); }
  finally { await client.end(); }
}
if (isMain(import.meta.url)) configureRuntimeCli(process.argv.slice(2)).catch(schemaScriptFailed);
