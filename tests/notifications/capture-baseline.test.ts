import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { Client } from "pg";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { spawnSync } from "node:child_process";
import * as baseline from "../../scripts/baseline-notification-capture";

describe("docs/specs/notifications.md: owner capture baseline", () => {
  let db: PGlite;
  const originalArgv = process.argv;
  beforeEach(async () => { db = await createTestDatabase(); });
  afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); process.argv = originalArgv; await db.close(); });
  async function state() { return (await db.query<{ capture_protocol: number | null; capture_generation: number | null; capture_started_at: Date | null }>("select capture_protocol,capture_generation,capture_started_at from notification_runtime where id=1")).rows[0]; }
  function tracked() {
    const queries: string[] = [];
    return { queries, connection: { async query<T>(text: string, params?: unknown[]) {
      queries.push(text);
      return { rows: (await db.query<T>(text, params)).rows };
    } } };
  }
  const writes = (queries: string[]) => queries.filter(text => /^\s*(?:insert|update|delete|truncate|create|alter|drop)\b/i.test(text));
  async function runtimeSnapshot() { return (await db.query("select to_jsonb(r) as state from notification_runtime r order by id")).rows; }
  it("starts one atomic metadata boundary without creating history, consent, warnings or mail", async () => {
    const { baselineNotificationCapture } = await import("../../scripts/baseline-notification-capture");
    expect(await baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true })).toMatchObject({ mode: "start", generation: 1, active: true });
    const before = await state();
    const repeated = tracked();
    expect(await baselineNotificationCapture(repeated.connection, { mode: "start", expectedGeneration: 1, writersDrained: true })).toMatchObject({ generation: 1, changed: false });
    expect(writes(repeated.queries)).toEqual([]);
    expect(await state()).toEqual(before);
    for (const table of ["search_changes", "notification_warning_observations", "notification_digest_items", "notification_preferences", "notification_opportunities", "notification_deliveries", "plan_events"])
      expect((await db.query(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: 0 }]);
  });
  it("requires explicit writer drain attestation and expected generation", async () => {
    const { baselineNotificationCapture } = await import("../../scripts/baseline-notification-capture");
    await expect(baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0 })).rejects.toThrow("writers_drained_required");
    await baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true });
    await expect(baselineNotificationCapture(db, { mode: "disable", expectedGeneration: 0 })).rejects.toThrow("capture_generation_changed");
    expect(await state()).toMatchObject({ capture_protocol: 1, capture_generation: 1 });
  });
  it("disables without losing the previous boundary, then restarts a new generation only explicitly", async () => {
    const { baselineNotificationCapture } = await import("../../scripts/baseline-notification-capture");
    await baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true });
    const original = await state();
    await baselineNotificationCapture(db, { mode: "disable", expectedGeneration: 1 });
    expect(await state()).toEqual({ ...original, capture_protocol: null });
    expect(await baselineNotificationCapture(db, { mode: "disable", expectedGeneration: 1 })).toMatchObject({ changed: false });
    await expect(baselineNotificationCapture(db, { mode: "start", expectedGeneration: 1, writersDrained: true })).rejects.toThrow("capture_restart_required");
    expect(await baselineNotificationCapture(db, { mode: "restart", expectedGeneration: 1, writersDrained: true })).toMatchObject({ generation: 2, active: true });
    expect(await state()).toMatchObject({ capture_protocol: 1, capture_generation: 2 });
  });
  it("rolls the entire boundary back when commit fails", async () => {
    const { baselineNotificationCapture } = await import("../../scripts/baseline-notification-capture");
    const failing = { query: async <T>(query: string, params?: unknown[]) => {
      if (query === "COMMIT") throw new Error("fixture_commit_failure");
      return { rows: (await db.query<T>(query, params)).rows };
    } };
    await expect(baselineNotificationCapture(failing, { mode: "start", expectedGeneration: 0, writersDrained: true })).rejects.toThrow("fixture_commit_failure");
    expect(await state()).toBeUndefined();
  });

  it("does not create a runtime row or issue DML when disabling capture that never started", async () => {
    const before = await runtimeSnapshot(), observed = tracked();
    expect(await baseline.baselineNotificationCapture(observed.connection, { mode: "disable", expectedGeneration: 0 })).toMatchObject({ mode: "disable", active: false, changed: false, generation: 0, startedAt: null });
    expect(await runtimeSnapshot()).toEqual(before);
    expect(await state()).toBeUndefined();
    expect(writes(observed.queries)).toEqual([]);
  });

  it("does not insert or update an existing inactive runtime on a repeated disable", async () => {
    await db.query("insert into notification_runtime(id) values(1)");
    const before = await runtimeSnapshot(), observed = tracked();
    expect(await baseline.baselineNotificationCapture(observed.connection, { mode: "disable", expectedGeneration: 0 })).toMatchObject({ active: false, changed: false });
    expect(await runtimeSnapshot()).toEqual(before);
    expect(writes(observed.queries)).toEqual([]);
  });

  it("inspects absent runtime metadata in a bounded read-only transaction without creating it", async () => {
    const before = await runtimeSnapshot(), observed = tracked();
    expect(await baseline.inspectNotificationCapture(observed.connection)).toEqual({ runtimeExists: false, protocol: null, generation: null, active: false, startedAt: null });
    expect(observed.queries[0]).toMatch(/^BEGIN READ ONLY$/i);
    expect(observed.queries).toContain("SET LOCAL lock_timeout='2s'");
    expect(observed.queries).toContain("SET LOCAL statement_timeout='10s'");
    expect(observed.queries.at(-1)).toBe("COMMIT");
    expect(observed.queries.join("\n")).not.toMatch(/for update|pg_advisory/i);
    expect(writes(observed.queries)).toEqual([]);
    expect(await runtimeSnapshot()).toEqual(before);
  });

  it("shows the current protocol, generation and full-precision boundary without changing any runtime state", async () => {
    await baseline.baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true });
    await db.query("update notification_runtime set capture_started_at='2026-11-26T12:34:56.123456Z',generation=17 where id=1");
    const before = await runtimeSnapshot(), observed = tracked();
    expect(await baseline.inspectNotificationCapture(observed.connection)).toEqual({ runtimeExists: true, protocol: 1, generation: 1, active: true, startedAt: "2026-11-26T12:34:56.123456Z" });
    expect(await runtimeSnapshot()).toEqual(before);
    expect(writes(observed.queries)).toEqual([]);
  });

  it("rolls back a failed read-only inspection without changing metadata", async () => {
    const before = await runtimeSnapshot(), queries: string[] = [];
    const failing = { async query<T>(text: string, params?: unknown[]) {
      queries.push(text);
      if (/^\s*SELECT/.test(text)) throw new Error("fixture_metadata_read_failure");
      return { rows: (await db.query<T>(text, params)).rows };
    } };
    await expect(baseline.inspectNotificationCapture(failing)).rejects.toThrow("fixture_metadata_read_failure");
    expect(queries.at(-1)).toBe("ROLLBACK");
    expect(await runtimeSnapshot()).toEqual(before);
  });

  it("an explicitly targeted CLI preview reads actual metadata and cannot mutate the fixture", async () => {
    await baseline.baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true });
    const before = await runtimeSnapshot(), queries: string[] = [], lines: string[] = [];
    // Replace only the network boundary; every SQL statement runs on real PGlite.
    vi.spyOn(Client.prototype, "connect").mockImplementation(async () => {});
    vi.spyOn(Client.prototype, "end").mockImplementation(async () => {});
    vi.spyOn(Client.prototype, "query").mockImplementation((async (text: string, params?: unknown[]) => {
      queries.push(text);
      return db.query(text, params);
    }) as Client["query"]);
    vi.spyOn(console, "log").mockImplementation((...values) => { lines.push(values.join(" ")); });
    vi.stubEnv("DATABASE_URL", "postgresql://fixture:secret-canary@local.invalid/fixture");
    process.argv = [originalArgv[0], "scripts/baseline-notification-capture.ts"];
    await baseline.captureBaselineCli();
    expect(lines.join("\n")).toContain("READ-ONLY PREVIEW");
    const result = lines.map(line => { try { return JSON.parse(line); } catch { return null; } }).find(value => value?.inspected === true);
    expect(result).toMatchObject({ dryRun: true, inspected: true, protocol: 1, generation: 1, active: true });
    expect(queries[0]).toBe("BEGIN READ ONLY");
    expect(writes(queries)).toEqual([]);
    expect(await runtimeSnapshot()).toEqual(before);
    expect(lines.join("\n")).not.toContain("secret-canary");
  });

  it("previews offline without DATABASE_URL and rejects missing drain attestation before opening an explicit target", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: "postgresql://fixture:secret-canary@127.0.0.1:1/fixture" };
    Reflect.deleteProperty(env, "NODE_ENV"); Reflect.deleteProperty(env, "NODE_USE_SYSTEM_CA");
    const offline = { ...env }; Reflect.deleteProperty(offline, "DATABASE_URL");
    const preview = spawnSync(process.execPath, ["--import", "tsx", "scripts/baseline-notification-capture.ts"], { env: offline, encoding: "utf8" });
    expect(preview.status).toBe(0); expect(preview.stdout).toContain("DRY RUN: no connection or writes");
    expect(preview.stdout).toContain("not-inspected");
    expect(preview.stdout).not.toContain("secret-canary");
    const refused = spawnSync(process.execPath, ["--import", "tsx", "scripts/baseline-notification-capture.ts", "--apply", "--expected-generation", "0"], { env, encoding: "utf8" });
    expect(refused.status).not.toBe(0); expect(refused.stderr).toContain("writers_drained_required");
    expect(refused.stderr).not.toContain("secret-canary");
  });

  it("prints only a fixed error when explicit-URL preview inspection fails", () => {
    const directory = mkdtempSync(join(tmpdir(), "realti-capture-cli-"));
    try {
      const preload = join(directory, "pg-error.mjs");
      writeFileSync(preload, `import {createRequire} from 'node:module';\nconst require=createRequire(${JSON.stringify(import.meta.url)});\nconst {Client}=require('pg');\nClient.prototype.connect=async()=>{throw new Error('PRIVATE-CONNECTION-DETAIL-CANARY secret-canary')};\nClient.prototype.end=async()=>{};\n`);
      const env = { ...process.env, DATABASE_URL: "postgresql://fixture:secret-canary@local.invalid/fixture" };
      Reflect.deleteProperty(env, "NODE_ENV"); Reflect.deleteProperty(env, "NODE_USE_SYSTEM_CA");
      const result = spawnSync(process.execPath, ["--import", preload, "--import", "tsx", "scripts/baseline-notification-capture.ts"], { env, encoding: "utf8" });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("capture_baseline_failed");
      expect(result.stdout + result.stderr).not.toContain("PRIVATE-CONNECTION-DETAIL-CANARY");
      expect(result.stdout + result.stderr).not.toContain("secret-canary");
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
