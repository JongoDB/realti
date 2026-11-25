import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { createLimitStore, LimitStorageError, reserveListingRead } from "../../lib/rate-limits";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";

describe("docs/specs/ci-hardening.md · RLT-30 storage outage", () => {
  beforeEach(async () => { await resetApp(); });
  afterEach(() => { vi.restoreAllMocks(); });
  it("fails closed without a fallback and captures no raw SQL, IP or email", async () => {
    const db = getDb();
    const failure = new Error("PRIVATE_SQL select email=canary@example.com ip=192.0.2.190");
    const transaction = vi.spyOn(db, "transaction").mockRejectedValue(failure);
    const streams = captureLogStreams();
    try {
      expect(await reserveListingRead("opaque-member")).toEqual({ ok: false, code: "limit_unavailable" });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(streams.lines()).toHaveLength(1);
      expect(JSON.parse(streams.lines()[0])).toMatchObject({ code: "limit_unavailable", level: "error" });
      expect(JSON.stringify(streams.lines())).not.toMatch(/PRIVATE_SQL|canary@example.com|192\.0\.2\.190/);
      const store = createLimitStore(db, "test-auth-secret");
      await expect(store.consume("192.0.2.190|/get-session", { max: 100, window: 60 })).rejects.toBeInstanceOf(LimitStorageError);
      await expect(store.reserve("magic_link_request", "canary@example.com")).rejects.toBeInstanceOf(LimitStorageError);
      transaction.mockRestore();
      expect((await db.execute(sql`select count(*)::int as n from request_limit_events`)).rows[0].n).toBe(0);
      expect((await db.execute(sql`select count(*)::int as n from auth_rate_limits`)).rows[0].n).toBe(0);
    } finally { streams.restore(); }
  });
});
