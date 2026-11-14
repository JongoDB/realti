import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { mailAttempts, notificationRuntime } from "../../lib/db/schema";
import type { SqlConnection } from "../../scripts/deal-schema-support";
import { resetNotificationKeyCheck } from "../../scripts/reset-notification-key-check";
import { resetApp } from "../helpers/db";

describe("docs/specs/notifications.md", () => {
  it("inspects and resets one check without returning its value or changing other runtime state", async () => {
    const { db } = await resetApp();
    const [before] = await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://sender.example", projectId: "prj_test", generation: 8,
      pauseReason: "configuration", hashKeyChecks: { test1: "PRIVATE_CHECK_CANARY", test2: "OTHER_CHECK_CANARY" } }).returning();
    const client = (db as unknown as { $client: PGlite }).$client;
    expect(await resetNotificationKeyCheck(client, "test1")).toEqual({ version: "test1", exists: true, dryRun: true });
    expect(await db.select().from(notificationRuntime)).toEqual([before]);
    expect(await resetNotificationKeyCheck(client, "test1", true)).toEqual({ version: "test1", exists: true, reset: true });
    expect(await db.select().from(notificationRuntime)).toEqual([{ ...before, hashKeyChecks: { test2: "OTHER_CHECK_CANARY" } }]);
    expect(await resetNotificationKeyCheck(client, "test1", true)).toEqual({ version: "test1", exists: false, reset: true });
    await expect(resetNotificationKeyCheck(client, "invalid version", true)).rejects.toThrow(/version/);
  });

  it.each(["live lease", "reserved attempt", "stale reserved attempt"])("refuses reset with a %s without changing runtime or attempts", async state => {
    const { db } = await resetApp();
    await db.insert(notificationRuntime).values({ id: 1, generation: 8, pauseReason: "configuration",
      hashKeyChecks: { test1: "PRIVATE_CHECK_CANARY", test2: "OTHER_CHECK_CANARY" },
      mailLeaseExpiresAt: state === "live lease" ? new Date(Date.now() + 3_600_000) : null });
    if (state !== "live lease") await db.insert(mailAttempts).values({ kind: "magic_link", recipientHash: "LOCAL_HASH_CANARY",
      hashKeyVersion: "different-version", outcome: "reserved",
      reservedAt: state === "stale reserved attempt" ? new Date("2000-01-01T00:00:00Z") : new Date() });
    const runtimeBefore = await db.select().from(notificationRuntime);
    const attemptsBefore = await db.select().from(mailAttempts);
    const client = (db as unknown as { $client: PGlite }).$client;
    await expect(resetNotificationKeyCheck(client, "test1", true)).rejects.toThrow(/drain|lease|reserved/i);
    expect(await db.select().from(notificationRuntime)).toEqual(runtimeBefore);
    expect(await db.select().from(mailAttempts)).toEqual(attemptsBefore);
    // Inspection remains read-only and available while writers are busy.
    expect(await resetNotificationKeyCheck(client, "test1")).toEqual({ version: "test1", exists: true, dryRun: true });
  });

  it("allows an expired lease and reconciled attempts without mutating either", async () => {
    const { db } = await resetApp();
    const [before] = await db.insert(notificationRuntime).values({ id: 1, mailLeaseExpiresAt: new Date("2000-01-01T00:00:00Z"),
      hashKeyChecks: { test1: "PRIVATE_CHECK_CANARY", test2: "OTHER_CHECK_CANARY" } }).returning();
    await db.insert(mailAttempts).values(["accepted", "unknown", "failed"].map(outcome => ({ kind: "magic_link", recipientHash: "LOCAL_HASH_CANARY", hashKeyVersion: "test1", outcome })));
    const attemptsBefore = await db.select().from(mailAttempts);
    const client = (db as unknown as { $client: PGlite }).$client;
    expect(await resetNotificationKeyCheck(client, "test1", true)).toEqual({ version: "test1", exists: true, reset: true });
    expect(await db.select().from(notificationRuntime)).toEqual([{ ...before, hashKeyChecks: { test2: "OTHER_CHECK_CANARY" } }]);
    expect(await db.select().from(mailAttempts)).toEqual(attemptsBefore);
  });

  it("checks reservations only after locking runtime and before deleting the check", async () => {
    const { db } = await resetApp();
    await db.insert(notificationRuntime).values({ id: 1, hashKeyChecks: { test1: "PRIVATE_CHECK_CANARY" } });
    const client = (db as unknown as { $client: PGlite }).$client;
    const statements: string[] = [];
    const traced: SqlConnection = { async query<T>(sql: string, params?: unknown[]) {
      statements.push(sql);
      return client.query<T>(sql, params);
    } };
    expect(await resetNotificationKeyCheck(traced, "test1", true)).toEqual({ version: "test1", exists: true, reset: true });
    const lock = statements.findIndex(sql => /notification_runtime.*for update/is.test(sql));
    const reservations = statements.findIndex(sql => /select.*mail_attempts/is.test(sql));
    const reset = statements.findIndex(sql => /update notification_runtime set hash_key_checks/i.test(sql));
    expect(statements[0]).toBe("begin");
    expect(lock).toBeGreaterThan(0);
    expect(reservations).toBeGreaterThan(lock);
    expect(reset).toBeGreaterThan(reservations);
    expect(statements.at(-1)).toBe("commit");
  });
});
