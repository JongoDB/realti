import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { notificationRuntime } from "../../lib/db/schema";
import { clearNotificationPause } from "../../scripts/clear-notification-pause";
import type { SqlConnection } from "../../scripts/deal-schema-support";
import { resetApp } from "../helpers/db";

describe("docs/specs/notifications.md", () => {
  let fixture: Awaited<ReturnType<typeof resetApp>>;
  let db: SqlConnection;
  let before: typeof notificationRuntime.$inferSelect;

  beforeEach(async () => {
    fixture = await resetApp();
    [before] = await fixture.db.insert(notificationRuntime).values({
      id: 1,
      senderOrigin: "https://sender.example",
      projectId: "prj_clear_pause_test",
      generation: 7,
      leaseToken: "11111111-1111-4111-8111-111111111111",
      leaseExpiresAt: new Date("2099-11-13T12:05:00Z"),
      mailLeaseToken: "22222222-2222-4222-8222-222222222222",
      mailLeaseExpiresAt: new Date("2099-11-13T12:03:00Z"),
      runStartedAt: new Date("2099-11-13T12:00:00Z"),
      nextAttemptAt: new Date("2099-11-13T12:01:00Z"),
      hashKeyChecks: { test1: "synthetic-key-check" },
      pauseReason: "daily_quota",
      pausedUntil: new Date("2099-11-14T12:00:00Z"),
    }).returning();
    db = { async query<T>(statement: string) {
      const { rows } = await fixture.db.execute(sql.raw(statement));
      return { rows: rows as T[] };
    } };
  });

  it("defaults to dry-run and preserves the entire paused runtime row", async () => {
    const result = await clearNotificationPause(db);
    expect(result).toMatchObject({ dryRun: true, reason: "daily_quota" });
    expect(new Date(result.expiry!)).toEqual(before.pausedUntil);
    expect(await fixture.db.select().from(notificationRuntime)).toEqual([before]);
  });

  it("clears only the pause while preserving sender origin, project, generation and both leases in PGlite", async () => {
    const result = await clearNotificationPause(db, true);
    expect(result).toMatchObject({ cleared: true, reason: "daily_quota" });
    expect(new Date(result.expiry!)).toEqual(before.pausedUntil);
    expect(await fixture.db.select().from(notificationRuntime)).toEqual([
      { ...before, pauseReason: null, pausedUntil: null },
    ]);
  });
});
