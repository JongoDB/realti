import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { resetApp } from "../helpers/db";
import { getDb } from "../../lib/db/client";

describe("docs/specs/notifications.md: RLT-56 capture protocol", () => {
  beforeEach(resetApp);
  it("takes the shared barrier before reading the capture generation and caches it only within that transaction", async () => {
    const { captureBarrier } = await import("../../lib/notifications/capture");
    await getDb().execute(sql`insert into notification_runtime(id,capture_protocol,capture_generation,capture_started_at)
      values(1,1,1,'2026-11-26T12:00:00.123456Z')`);
    await getDb().transaction(async tx => {
      const state = await captureBarrier(tx);
      expect(state).toEqual({ generation: 1, startedAt: "2026-11-26T12:00:00.123456Z" });
      expect(await captureBarrier(tx)).toBe(state);
    });
    await getDb().execute(sql`update notification_runtime set capture_generation=2`);
    await getDb().transaction(async tx => { expect((await captureBarrier(tx))?.generation).toBe(2); });
  });
  it("cannot journal by passing a made-up capture state or a state from another transaction", async () => {
    const { captureBarrier, journalChange } = await import("../../lib/notifications/capture");
    const input = { searchId: crypto.randomUUID(), kind: "home.added" as const, originId: crypto.randomUUID(), homeId: crypto.randomUUID() };
    await getDb().transaction(async tx => {
      await expect(journalChange(tx, { generation: 1, startedAt: "2026-11-26T00:00:00Z" }, input)).rejects.toThrow("capture_barrier_required");
      expect(await captureBarrier(tx)).toBeNull();
      await journalChange(tx, null, input);
    });
    expect((await getDb().execute(sql`select id from search_changes`)).rows).toHaveLength(0);
  });
});
