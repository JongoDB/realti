import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { notificationRuntime } from "../../lib/db/schema";
import { resetNotificationKeyCheck } from "../../scripts/reset-notification-key-check";
import { resetApp } from "../helpers/db";

describe("docs/specs/notifications.md", () => {
  it("inspects and resets one check without returning its value or changing other runtime state", async () => {
    const { db } = await resetApp();
    const [before] = await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://sender.example", projectId: "prj_test", generation: 8,
      pauseReason: "configuration", hashKeyChecks: { test1: "PRIVATE_CHECK_CANARY", test2: "OTHER_CHECK_CANARY" } }).returning();
    const client = (db as unknown as { $client: PGlite }).$client;
    expect(await resetNotificationKeyCheck(client, "test1")).toEqual({ version: "test1", exists: true });
    expect(await db.select().from(notificationRuntime)).toEqual([before]);
    expect(await resetNotificationKeyCheck(client, "test1", true)).toEqual({ version: "test1", exists: true });
    expect(await db.select().from(notificationRuntime)).toEqual([{ ...before, hashKeyChecks: { test2: "OTHER_CHECK_CANARY" } }]);
    expect(await resetNotificationKeyCheck(client, "test1", true)).toEqual({ version: "test1", exists: false });
    await expect(resetNotificationKeyCheck(client, "invalid version", true)).rejects.toThrow(/version/);
  });
});
