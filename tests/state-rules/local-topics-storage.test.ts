import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { canonicalJson, ruleContentHash, statePackSchema, type StatePack } from "@/lib/state-rules/model";
import { immutablePack, importStatePack, readImportedPacks } from "@/lib/state-rules/packs";
import { basePack, rule } from "../fixtures/state-packs/builders";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

// Captured before the optional schema field from commit
// 5ec9af382fe2e795e6400e047d472c2581933219, using git-show copies of its
// model, importedEnvelope/immutablePack functions and original fixture JSON.
// These literals must not be regenerated from the implementation under test.
const legacyHashes = {
  TX: "eb148d36c5267e1288802308ff0db22361adaa1aaa3e7ce170121a29adec6dce",
  CA: "621ae0e118dbec9a7fa455625a83d81ca01fb3a7f399ee0b3904638c4ef0a60c",
  MD: "7e15b80497adf93d3c70777b3276ade722f3cd28cd7e63d37eebc61ec81b8653",
  PA: "c11d5d219068f0c0f94a0676a4c6338bb155f2d6850991e2ad1cf07a3910cf61",
  AL: "864816132832a4b2f43550b920374b11c73f4d5615afa9d92b92366b7cf800a2",
  MS: "d646fa0eaea0cdfea23db0ea54a673961eff97ac0b95d32a18158726c90081b5",
} as const;
const legacyPublicPackHash = "c3d77f87d0b6545c105a95a39346870f3886f42eb740a17ca59882c4dd27c45c";
const digest = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
const absent = (pack: StatePack) => expect(Object.hasOwn(pack.coverage, "localTopics")).toBe(false);
function syntheticPack() {
  return statePackSchema.parse({ ...basePack("MD"), rules: [rule("MD.storage.synthetic", {
    kind: "task", label: "Synthetic local coverage storage fixture", requiredDocumentCode: null,
  }, { topic: "disclosure", phase: "pre_offer" })] });
}

describe("docs/specs/state-pa.md and docs/specs/state-rules.md — localTopics storage and legacy hashes", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(Object.entries(legacyHashes))("preserves the stored pre-change %s fixture hash without materializing an absent declaration", (state, expected) => {
    const raw = JSON.parse(readFileSync(new URL(`../fixtures/state-packs/${state}/1.json`, import.meta.url), "utf8"));
    const parsed = statePackSchema.parse(raw), immutable = immutablePack(parsed);
    expect(Object.hasOwn(raw.coverage, "localTopics")).toBe(false);
    absent(parsed); absent(immutable);
    expect(digest(immutable)).toBe(expected);
    // Exercise the existing JSON serialization boundary, not a future admin
    // export API. Fixture packs remain fixture-only and are never imported.
    const exported = JSON.stringify(immutable);
    expect(exported).not.toContain('"localTopics"');
    const roundTrip = statePackSchema.parse(JSON.parse(exported));
    absent(roundTrip);
    expect(digest(immutablePack(roundTrip))).toBe(expected);
  });

  it("retains a synthetic declaration through parsing, normalization and JSON export without changing rule hashes", () => {
    const original = syntheticPack();
    const declaration = [
      { topic: "disclosure", scopeField: "countySubdivisionGeoid" },
      { topic: "disclosure", scopeField: "placeGeoid" },
    ];
    const input = { ...original, coverage: { ...original.coverage, localTopics: declaration } };
    const parsed = statePackSchema.parse(input), immutable = immutablePack(parsed);
    expect(parsed.fixtureOnly).toBe(true);
    expect(parsed.sources.every(source => source.synthetic)).toBe(true);
    expect(parsed.coverage.localTopics).toEqual(declaration);
    expect(immutable.coverage.localTopics).toEqual(declaration);
    const exported = JSON.stringify(immutable);
    const roundTrip = statePackSchema.parse(JSON.parse(exported));
    expect(roundTrip.coverage.localTopics).toEqual(declaration);
    expect(digest(immutablePack(roundTrip))).toBe(digest(immutable));
    expect(digest(immutable)).not.toBe(digest(immutablePack(original)));
    expect(roundTrip.rules.map(ruleContentHash)).toEqual(original.rules.map(ruleContentHash));
    absent(original);
  });

  it("distinguishes an explicitly empty declaration from absence in immutable pack hashing", () => {
    const original = syntheticPack();
    const explicit = statePackSchema.parse({ ...original, coverage: { ...original.coverage, localTopics: [] } });
    expect(explicit.fixtureOnly).toBe(true);
    expect(explicit.sources.every(source => source.synthetic)).toBe(true);
    expect(Object.hasOwn(explicit.coverage, "localTopics")).toBe(true);
    expect(explicit.coverage.localTopics).toEqual([]);
    expect(digest(immutablePack(explicit))).not.toBe(digest(immutablePack(original)));
    absent(original);
  });

  it("does not let a local declaration bypass fixture-only or synthetic import rejection", async () => {
    const original = syntheticPack();
    const local = statePackSchema.parse({ ...original, coverage: { ...original.coverage, localTopics: [{ topic: "disclosure", scopeField: "countySubdivisionGeoid" }] } });
    expect(local.fixtureOnly).toBe(true);
    expect(local.sources.every(source => source.synthetic)).toBe(true);
    const connect = vi.fn(async () => { throw new Error("Fixture import must not connect"); });
    await expect(importStatePack(local, { apply: true, databaseUrl: "postgresql://localhost/rlt114-isolated", importedBy: actorId, connect })).rejects.toThrow(/fixture-only|synthetic/i);
    expect(connect).not.toHaveBeenCalled();
  });

  describe("unchanged legacy import input", () => {
    let db: PGlite;
    beforeAll(async () => { db = await resetStorage(); });
    afterAll(async () => { await db?.close(); });

    it("retains the old stored release hash and replays without writes or a synthesized declaration", async () => {
      // This is the existing public-evidence import fixture, unchanged and
      // without localTopics. No local-topic fixture crosses import trust gates.
      const input = publicPack();
      absent(input);
      expect(input.fixtureOnly).toBe(false);
      expect(input.sources.every(source => !source.synthetic)).toBe(true);
      expect(digest(immutablePack(input))).toBe(legacyPublicPackHash);
      const options = { apply: true, databaseUrl: "postgresql://localhost/rlt114-isolated", importedBy: actorId, connect: async () => db };
      await importStatePack(input, options);
      const before = (await db.query<{ pack: StatePack; content_hash: string }>("SELECT * FROM state_pack_releases")).rows;
      expect(before).toHaveLength(1);
      expect(before[0].content_hash).toBe(legacyPublicPackHash);
      absent(before[0].pack);
      const replay = await importStatePack(input, options);
      expect(Object.values(replay.inserts).every(value => value === 0)).toBe(true);
      expect((await db.query("SELECT * FROM state_pack_releases")).rows).toEqual(before);
      const loaded = await readImportedPacks(db);
      expect(loaded).toHaveLength(1);
      absent(loaded[0]);
      expect(digest(immutablePack(loaded[0]))).toBe(legacyPublicPackHash);
    });
  });
});
