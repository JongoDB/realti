// Owner-only metadata cutover. No dotenv, history scan, backfill or consent writes.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import type { SqlConnection } from "./deal-schema-support.ts";

export type CaptureBaselineOptions = {
  mode: "start" | "disable" | "restart";
  expectedGeneration: number;
  writersDrained?: boolean;
};

/** Explicit-target preview: metadata only, with database-enforced read-only SQL. */
export async function inspectNotificationCapture(db: SqlConnection) {
  await db.query("BEGIN READ ONLY");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    const { rows } = await db.query<{ capture_protocol: number | null; capture_generation: number | null; started_at: string | null }>(
      `SELECT capture_protocol,capture_generation,
        to_char(capture_started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at
       FROM notification_runtime WHERE id=1`);
    const current = rows[0];
    await db.query("COMMIT");
    return { runtimeExists: current !== undefined, protocol: current?.capture_protocol ?? null,
      generation: current?.capture_generation ?? null, active: current?.capture_protocol === 1,
      startedAt: current?.started_at ?? null };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function baselineNotificationCapture(db: SqlConnection, options: CaptureBaselineOptions) {
  if (!Number.isSafeInteger(options.expectedGeneration) || options.expectedGeneration < 0) throw new Error("invalid_capture_generation");
  if (!["start", "disable", "restart"].includes(options.mode)) throw new Error("invalid_capture_mode");
  if (options.mode !== "disable" && !options.writersDrained) throw new Error("writers_drained_required");
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='10s'");
    // Every new writer takes this same barrier shared BEFORE domain locks.
    await db.query("SELECT pg_advisory_xact_lock(104,56)");
    const { rows } = await db.query<{ capture_protocol: number | null; capture_generation: number | null; started_at: string | null }>(
      `SELECT capture_protocol,capture_generation,
        to_char(capture_started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at
       FROM notification_runtime WHERE id=1 FOR UPDATE`);
    const current = rows[0];
    const generation = current?.capture_generation ?? 0;
    if (generation !== options.expectedGeneration) throw new Error("capture_generation_changed");
    let changed = false;
    let active = current?.capture_protocol === 1;
    let next = generation;
    let startedAt = current?.started_at ?? null;
    if (options.mode === "disable") {
      if (active) {
        await db.query("UPDATE notification_runtime SET capture_protocol=NULL WHERE id=1");
        active = false; changed = true;
      }
    } else if (options.mode === "start" && active) {
      // Repeating the active generation never advances its lower bound.
    } else {
      if (options.mode === "start" && generation !== 0) throw new Error("capture_restart_required");
      if (options.mode === "restart" && (active || generation === 0)) throw new Error("capture_disable_before_restart");
      await db.query("INSERT INTO notification_runtime(id) VALUES(1) ON CONFLICT DO NOTHING");
      next = generation + 1;
      const updated = await db.query<{ started_at: string }>(`UPDATE notification_runtime
        SET capture_protocol=1,capture_generation=$1,capture_started_at=clock_timestamp()
        WHERE id=1 RETURNING to_char(capture_started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at`, [next]);
      startedAt = updated.rows[0].started_at; active = true; changed = true;
    }
    await db.query("COMMIT");
    return { mode: options.mode, generation: next, active, changed, startedAt };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

// No URL: offline preview. Explicit URL: read-only inspection. Only --apply writes.
// Usage: node --import tsx scripts/baseline-notification-capture.ts [--apply --expected-generation N --writers-drained] [--disable|--restart]
export async function captureBaselineCli() {
  const args = process.argv.slice(2);
  let apply = false; let writersDrained = false;
  let mode: CaptureBaselineOptions["mode"] = "start";
  let expectedGeneration: number | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--apply" && !apply) apply = true;
    else if (arg === "--writers-drained" && !writersDrained) writersDrained = true;
    else if ((arg === "--disable" || arg === "--restart") && mode === "start") mode = arg.slice(2) as "disable" | "restart";
    else if (arg === "--expected-generation" && expectedGeneration === undefined && /^\d+$/.test(args[index + 1] ?? "")) expectedGeneration = Number(args[++index]);
    else throw new Error("Use --apply, --expected-generation N, --writers-drained and optional --disable|--restart");
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (apply && (!databaseUrl || expectedGeneration === undefined)) throw new Error("--apply requires explicit DATABASE_URL and --expected-generation");
  if (apply && mode !== "disable" && !writersDrained) throw new Error("writers_drained_required");
  const db = databaseUrl ? new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 }) : null;
  console.log(`Target host: ${JSON.stringify(db?.host ?? "<not set>")}; database: ${JSON.stringify(db?.database ?? "<not set>")}`);
  if (!db) {
    console.log(`DRY RUN: no connection or writes. Mode=${mode}. Current protocol/generation: not-inspected. Apply 0024 before deploying these writers; drain old writers before start/restart. The owner alone applies the baseline.`);
  } else {
    try {
      await db.connect();
      if (apply) console.log(JSON.stringify(await baselineNotificationCapture(db, { mode, expectedGeneration: expectedGeneration!, writersDrained })));
      else {
        const current = await inspectNotificationCapture(db);
        console.log(`READ-ONLY PREVIEW: current capture metadata inspected; no writes. Mode=${mode}.`);
        console.log(JSON.stringify({ dryRun: true, inspected: true, mode, ...current }));
      }
    } finally { await db.end(); }
  }
}
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  captureBaselineCli().catch(error => {
    const allowed = new Set(["writers_drained_required", "capture_generation_changed", "capture_restart_required", "capture_disable_before_restart", "invalid_capture_generation", "invalid_capture_mode"]);
    console.error(error instanceof Error && allowed.has(error.message) ? error.message : "capture_baseline_failed"); process.exitCode = 1;
  });
}
