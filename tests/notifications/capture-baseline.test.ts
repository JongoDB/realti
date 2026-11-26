import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { spawnSync } from "node:child_process";

describe("docs/specs/notifications.md: owner capture baseline", () => {
  let db: PGlite;
  beforeEach(async () => { db = await createTestDatabase(); });
  afterEach(async () => { await db.close(); });
  async function state() { return (await db.query<{ capture_protocol: number | null; capture_generation: number | null; capture_started_at: Date | null }>("select capture_protocol,capture_generation,capture_started_at from notification_runtime where id=1")).rows[0]; }
  it("starts one atomic metadata boundary without creating history, consent, warnings or mail", async () => {
    const { baselineNotificationCapture } = await import("../../scripts/baseline-notification-capture");
    expect(await baselineNotificationCapture(db, { mode: "start", expectedGeneration: 0, writersDrained: true })).toMatchObject({ mode: "start", generation: 1, active: true });
    const before = await state();
    expect(await baselineNotificationCapture(db, { mode: "start", expectedGeneration: 1, writersDrained: true })).toMatchObject({ generation: 1, changed: false });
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
  it("previews offline and rejects missing drain attestation before opening even an explicit target", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: "postgresql://fixture:secret-canary@127.0.0.1:1/fixture" };
    Reflect.deleteProperty(env, "NODE_ENV"); Reflect.deleteProperty(env, "NODE_USE_SYSTEM_CA");
    const preview = spawnSync(process.execPath, ["--import", "tsx", "scripts/baseline-notification-capture.ts"], { env, encoding: "utf8" });
    expect(preview.status).toBe(0); expect(preview.stdout).toContain("DRY RUN: no connection or writes");
    expect(preview.stdout).not.toContain("secret-canary");
    const refused = spawnSync(process.execPath, ["--import", "tsx", "scripts/baseline-notification-capture.ts", "--apply", "--expected-generation", "0"], { env, encoding: "utf8" });
    expect(refused.status).not.toBe(0); expect(refused.stderr).toContain("writers_drained_required");
    expect(refused.stderr).not.toContain("secret-canary");
  });
});
