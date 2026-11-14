import { mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as snapshots from "./db-snapshot.mjs";

const construction = vi.hoisted(() => ({ forbidInit: false }));
vi.mock("node:fs/promises", async original => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, stat: vi.fn(actual.stat) };
});
vi.mock("@electric-sql/pglite", async original => {
  const actual = await original<typeof import("@electric-sql/pglite")>();
  return { ...actual, PGlite: new Proxy(actual.PGlite, {
    construct(target, args, receiver) {
      if (construction.forbidInit && !args[0]?.loadDataDir) throw new Error("unexpected worker initdb");
      return Reflect.construct(target, args, receiver);
    },
  }) };
});

describe("docs/specs/ci-hardening.md — RLT-112 snapshot cache lifecycle", () => {
  let folder: string;
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), "rlt112-cache-")); });
  afterEach(async () => { construction.forbidInit = false; await rm(folder, { recursive: true, force: true }); });

  it("keeps the current key and removes stale tar snapshots", async () => {
    for (const name of ["current.tar", "current-before-0000.tar", "old.tar", "old-before-0014.tar", "notes.txt"]) await writeFile(join(folder, name), "fixture");
    await snapshots.pruneSnapshotCache(folder, "current");
    expect((await readdir(folder)).sort()).toEqual(["current-before-0000.tar", "current.tar", "notes.txt"]);
  });
  it("removes orphaned temporary writes only after one hour", async () => {
    const now = Date.now();
    for (const name of ["old.tmp", "active.tmp"]) await writeFile(join(folder, name), "fixture");
    await utimes(join(folder, "old.tmp"), new Date(now - 3_600_001), new Date(now - 3_600_001));
    await snapshots.pruneSnapshotCache(folder, "current", now);
    expect(await readdir(folder)).toEqual(["active.tmp"]);
  });
  it("tolerates a concurrent writer publishing its temporary file during pruning", async () => {
    const temporary = join(folder, "active.tmp");
    await writeFile(temporary, "fixture");
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(stat).mockImplementationOnce(async path => {
      await rename(temporary, join(folder, "current.tar"));
      return actual.stat(path);
    });
    await expect(snapshots.pruneSnapshotCache(folder, "current")).resolves.toBeUndefined();
    expect(await readdir(folder)).toEqual(["current.tar"]);
  });
  it("reports a missing Vitest boundary without booting a database in the worker", async () => {
    construction.forbidInit = true;
    await expect(snapshots.createTestDatabase({ before: "9999_" })).rejects.toThrow("Export migration from its scripts/apply-*-schema.ts, or add the boundary to the explicit list in tests/helpers/db-snapshot.mjs");
  });
  it("registers a new schema script's exported migration automatically", async () => {
    await writeFile(join(folder, "apply-future-schema.ts"), 'export const migration = "0018_future.sql";');
    expect(snapshots.schemaMigrationBoundaries(folder)).toContain("0018_");
  });
  it("includes the migrator version in the cache key", () => {
    expect(snapshots.snapshotKey(folder, { pglite: "same", drizzle: "first" })).not.toBe(snapshots.snapshotKey(folder, { pglite: "same", drizzle: "second" }));
  });
  it("replaces a truncated cached file once and opens the repaired database", async () => {
    const good = await readFile(await snapshots.prepareDatabaseSnapshot());
    const path = join(folder, "broken.tar");
    await writeFile(path, "truncated");
    let repairs = 0;
    const db = await snapshots.openSnapshot(path, async () => { repairs++; await writeFile(path, good); });
    try {
      expect((await db.query("SELECT 42 AS value")).rows).toEqual([{ value: 42 }]);
      expect(repairs).toBe(1);
    } finally { await db.close(); }
  });
  it("stops after one unsuccessful repair and discards the broken file", async () => {
    const path = join(folder, "broken.tar");
    await writeFile(path, "truncated");
    let repairs = 0;
    await expect(snapshots.openSnapshot(path, async () => { repairs++; await writeFile(path, "still truncated"); })).rejects.toThrow();
    expect(repairs).toBe(1);
    expect(await readdir(folder)).toEqual([]);
  });
});
