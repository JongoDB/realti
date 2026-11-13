import { describe, expect, it, vi } from "vitest";
import { prepareTestDb, resetApp, insertUser } from "./db";
import { getDb } from "../../lib/db/client";
import { user } from "../../lib/db/schema";

// A worker must be able to open the migrated fixture without replaying DDL.
vi.mock("drizzle-orm/pglite/migrator", () => ({
  migrate: () => { throw new Error("per-file migration replay"); },
}));

describe("docs/specs/ci-hardening.md — RLT-112 snapshot-backed app fixture", () => {
  it("prepares without migrating, preserves fixture helpers, and resets saved users", async () => {
    await expect(prepareTestDb()).resolves.toBeUndefined();
    const first = getDb();
    await prepareTestDb();
    expect(getDb()).toBe(first);
    await resetApp();
    const actor = await insertUser("Snapshot@Example.COM");
    expect(actor.email).toBe("snapshot@example.com");
    expect(await first.select({ id: user.id }).from(user)).toEqual([{ id: actor.id }]);
    const { db, mailer } = await resetApp();
    expect(db).toBe(first);
    expect(mailer).toBeDefined();
    expect(await db.select().from(user)).toEqual([]);
  });
});
