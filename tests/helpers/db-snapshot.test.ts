import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, snapshotKey } from "./db-snapshot.mjs";

describe("docs/specs/ci-hardening.md — RLT-112 migrated clone isolation", () => {
  let left: PGlite;
  let right: PGlite;
  beforeAll(async () => {
    left = await createTestDatabase();
    right = await createTestDatabase();
  });
  afterAll(async () => { await left?.close(); await right?.close(); });

  it("loads the final migration and isolates both rows and DDL between clones", async () => {
    await left.exec(`CREATE TABLE snapshot_probe (value int);
      INSERT INTO snapshot_probe VALUES (42);
      INSERT INTO "user" (id,email,email_verified,created_at,updated_at)
      VALUES ('snapshot-user','snapshot@example.com',true,now(),now())`);
    expect((await right.query("SELECT to_regclass('public.snapshot_probe') AS name")).rows).toEqual([{ name: null }]);
    expect((await right.query('SELECT count(*)::int AS count FROM "user"')).rows).toEqual([{ count: 0 }]);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string; when: number }[] };
    const expected = await Promise.all(journal.entries.map(async entry => ({
      hash: createHash("sha256").update(await readFile(`drizzle/${entry.tag}.sql`)).digest("hex"),
      created_at: String(entry.when),
    })));
    expect((await right.query('SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows).toEqual(expected);
    expect((await left.query("SELECT * FROM snapshot_probe")).rows).toEqual([{ value: 42 }]);
  });
  it("starts a historical clone before the requested migration and still applies that migration explicitly", async () => {
    const db = await createTestDatabase({ before: "0014_" });
    try {
      expect((await db.query("SELECT to_regclass('public.state_rules') AS name")).rows).toEqual([{ name: null }]);
      expect((await db.query("SELECT to_regclass('public.plans')::text AS name")).rows).toEqual([{ name: "plans" }]);
      await db.exec(await readFile("drizzle/0014_state_pack_tables.sql", "utf8"));
      expect((await db.query("SELECT to_regclass('public.state_rules')::text AS name")).rows).toEqual([{ name: "state_rules" }]);
    } finally { await db.close(); }
  });
  it("provides an initialized empty database without installing application tables", async () => {
    const db = await createTestDatabase({ before: "0000_" });
    try {
      expect((await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows).toEqual([]);
    } finally { await db.close(); }
  });
});

describe("docs/specs/ci-hardening.md — RLT-112 migration-content cache key", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "rlt112-key-"));
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), '{"entries":[]}');
    await writeFile(join(folder, "0000_first.sql"), "SELECT 1;");
  });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  it.each(["0000_first.sql", "meta/_journal.json"])("invalidates when %s bytes change", async name => {
    const before = snapshotKey(folder);
    expect(snapshotKey(folder)).toBe(before);
    await writeFile(join(folder, name), "changed content");
    expect(snapshotKey(folder)).not.toBe(before);
  });
  it("invalidates added or removed migrations even if the journal is unchanged", async () => {
    const before = snapshotKey(folder);
    await writeFile(join(folder, "0001_new.sql"), "SELECT 2;");
    expect(snapshotKey(folder)).not.toBe(before);
    await rm(join(folder, "0001_new.sql"));
    expect(snapshotKey(folder)).toBe(before);
  });
});
