import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notificationPreferences } from "../../lib/db/schema";
import { datedReminderFixture } from "./reminder-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/notifications.md: digest selection shares its caller transaction", () => {
  beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T12:00:00Z")); await resetApp(); });
  afterEach(() => vi.useRealTimers());
  it("rolls access tracking back with the caller instead of committing a nested transaction", async () => {
    const f = await datedReminderFixture(1);
    await f.db.execute((await import("drizzle-orm")).sql`insert into notification_runtime(id,capture_protocol,capture_generation,capture_started_at) values(1,1,1,clock_timestamp()-interval '1 day')`);
    const { reconcileDigestAccessInTransaction } = await import("../../lib/notifications/digest-access");
    await expect(f.db.transaction(async tx => {
      expect(await reconcileDigestAccessInTransaction(tx, f.owner.id, f.searchId)).not.toBeNull();
      expect((await tx.select().from(notificationPreferences))[0].digestAccessBaseline).not.toBeNull();
      throw new Error("rollback owned digest transaction");
    })).rejects.toThrow("rollback owned digest transaction");
    expect((await f.db.select().from(notificationPreferences))[0].digestAccessBaseline).toBeNull();
  });
});
