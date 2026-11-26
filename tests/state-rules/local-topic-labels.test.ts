import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import * as model from "../../lib/state-rules/model";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { immutablePack, importStatePack, readImportedPacks } from "../../lib/state-rules/packs";
import { basePack, citation, confirmed, rule } from "../fixtures/state-packs/builders";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

const { canonicalJson, localScopeFields, ruleContentHash, statePackSchema } = model;
const digest = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
const now = "2026-11-26";
const label = "Resale inspection/certificate";
const declaration = { topic: "disclosure", scopeField: "countySubdivisionGeoid" };
const invalidLabels: unknown[] = ["", " ", "\t", " padded", "padded ", "line\nbreak", "a\u0000b", "a\u007fb", "a\u200bb", "a\u202eb",
  "<b>Resale</b>", "{{source}}", "Name ${household}", "x".repeat(81), null, 42, {}, ["Resale"]];
const labelled = (value: unknown) => {
  const raw = basePack("PA");
  return { ...raw, coverage: { ...raw.coverage, localTopics: [{ ...declaration, label: value }] } };
};
const entries = () => (["disclosure", "funding"] as const).flatMap(topic => localScopeFields.map(scopeField => ({ topic, scopeField })));
const packWithEntries = (localTopics: unknown[]) => {
  const raw = basePack("PA");
  return { ...raw, coverage: { ...raw.coverage, localTopics } };
};

function localPack(withLabel: boolean) {
  const raw = basePack("MD");
  raw.facts.push({ key: "terms.stage", type: "enum", values: ["pre_offer", "under_contract"], label: "Transaction stage", askRole: "agent" });
  const scope = { state: "MD", countySubdivisionGeoid: "2403199999" };
  raw.rules.push(rule("MD.labels.local", { kind: "task", label: "Confirm the synthetic requirement", requiredDocumentCode: null }, {
    topic: "disclosure", scope, appliesWhen: { eq: ["terms.stage", "under_contract"] }, askRole: "title",
  }));
  raw.coverage.topics.push({ topic: "disclosure", scope, status: "covered", ruleIds: ["MD.labels.local"], citations: [citation],
    reason: "Synthetic researched scope, never household or source-derived display text.", askRole: "title" });
  return statePackSchema.parse({ ...raw, coverage: { ...raw.coverage,
    localTopics: [{ ...declaration, ...(withLabel ? { label } : {}) }] } });
}
const stripDisplayCauses = (value: unknown) => JSON.parse(JSON.stringify(value, (key, entry) => key === "coverageCauses" ? undefined : entry));

describe("docs/specs/state-rules.md — local coverage display labels (RLT-43)", () => {
  it("accepts the optional local-topic display label without changing its declared scope", () => {
    expect(statePackSchema.parse(labelled(label)).coverage.localTopics).toEqual([{ ...declaration, label }]);
  });

  it.each(["x", "x".repeat(80), "Resale & occupancy", "Certificat d’occupation"])("accepts bounded literal plain text: %s", value => {
    expect(statePackSchema.parse(labelled(value)).coverage.localTopics).toEqual([{ ...declaration, label: value }]);
  });

  it.each(invalidLabels.map((value, index) => ({ value, index })))("rejects invalid label case $index without trimming, interpolation or coercion", ({ value }) => {
    expect(statePackSchema.safeParse(labelled(value)).success).toBe(false);
  });

  it("retains strict declaration keys and pair uniqueness when labels are present", () => {
    const entry = { ...declaration, label };
    expect(statePackSchema.safeParse(packWithEntries([{ ...entry, hidden: "value" }])).success).toBe(false);
    expect(statePackSchema.safeParse(packWithEntries([entry, { ...entry, label: "Another label" }])).success).toBe(false);
  });

  it("caps distinct effective labels at 13 while allowing many pairs sharing one label", () => {
    const distinct = entries().map((entry, index) => ({ ...entry, label: `Label ${String(index).padStart(2, "0")}` }));
    expect(statePackSchema.safeParse(packWithEntries(distinct.slice(0, 13))).success).toBe(true);
    expect(statePackSchema.safeParse(packWithEntries(distinct)).success).toBe(false);
    expect(statePackSchema.parse(packWithEntries(distinct.map(entry => ({ ...entry, label: "Shared cause" })))).coverage.localTopics).toHaveLength(14);
  });

  it("counts omitted-label defaults in the same 13-label limit without storing those defaults", () => {
    const all = entries(), distinct = all.slice(0, 13).map((entry, index) => ({ ...entry, label: `Label ${index}` }));
    const input = [...distinct, all[13]];
    expect(statePackSchema.safeParse(packWithEntries(input)).success).toBe(false);
    // The last funding entry defaults to Local funding, so sharing that exact
    // effective label keeps 14 declarations within the 13-distinct-label bound.
    distinct[0].label = "Local funding";
    const parsed = statePackSchema.parse(packWithEntries([...distinct, all[13]]));
    expect(parsed.coverage.localTopics?.at(-1)).toEqual(all[13]);
    expect(parsed.coverage.localTopics?.at(-1)).not.toHaveProperty("label");
  });

  it("unlabelled legacy declarations preserve exact canonical bytes and omission through parse and export", () => {
    const input = packWithEntries([declaration]);
    const before = canonicalJson(input);
    const parsed = statePackSchema.parse(input);
    expect(canonicalJson(parsed)).toBe(before);
    expect(parsed.coverage.localTopics?.[0]).not.toHaveProperty("label");
    const exported = immutablePack(parsed);
    expect(canonicalJson(exported)).toBe(before);
    const roundTrip = statePackSchema.parse(JSON.parse(JSON.stringify(exported)));
    expect(canonicalJson(roundTrip)).toBe(before);
    expect(digest(roundTrip)).toBe(digest(input));
    expect(roundTrip.coverage.localTopics?.[0]).not.toHaveProperty("label");
  });

  it("labels change pack evidence hashes without changing rule hashes or any eligibility/applicability result", () => {
    const legacy = localPack(false), display = localPack(true);
    expect(digest(immutablePack(display))).not.toBe(digest(immutablePack(legacy)));
    expect(display.rules.map(ruleContentHash)).toEqual(legacy.rules.map(ruleContentHash));
    const checks = legacy.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
    const known: model.Facts = { "home.state": confirmed("MD"), "home.countySubdivisionGeoid": confirmed("2403199999", "census"),
      "terms.stage": confirmed("under_contract") };
    const unknown = { ...known }; delete unknown["terms.stage"];
    const other = { ...known, "home.countySubdivisionGeoid": confirmed("2403188888", "census") };
    for (const facts of [known, unknown, other]) {
      const before = createRuleEngine(legacy, checks).evaluateRules(facts, now);
      const after = createRuleEngine(display, checks).evaluateRules(facts, now);
      expect(stripDisplayCauses(after)).toEqual(stripDisplayCauses(before));
    }
  });
});

describe("docs/specs/state-rules.md — bounded validated coverage causes", () => {
  it("preserves 1 and 16 already-sorted plain causes, using locale-independent ordering", () => {
    expect(model.coverageCausesSchema.parse([label])).toEqual([label]);
    const sixteen = Array.from({ length: 16 }, (_, index) => `Cause ${String(index).padStart(2, "0")}`);
    expect(model.coverageCausesSchema.parse(sixteen)).toEqual(sixteen);
    expect(model.coverageCausesSchema.parse(["A", "Z", "a"])).toEqual(["A", "Z", "a"]);
  });

  it("rejects empty, oversized, duplicate or unsorted cause arrays rather than truncating or reordering", () => {
    for (const value of [[], Array.from({ length: 17 }, (_, index) => `Cause ${String(index).padStart(2, "0")}`),
      ["Same", "Same"], ["z", "a"], ["A", "a", "Z"], "Resale", null])
      expect(model.coverageCausesSchema.safeParse(value).success).toBe(false);
  });

  it.each(invalidLabels.map((value, index) => ({ value, index })))("applies the same plain-text contract to cause case $index", ({ value }) => {
    expect(model.coverageCausesSchema.safeParse([value]).success).toBe(false);
  });
});

describe("docs/specs/state-rules.md — label import/storage/export evidence", () => {
  let db: PGlite | undefined;
  afterEach(async () => { await db?.close(); db = undefined; });

  it.each([false, true])("retains omitted or supplied labels across actual canonical-PGlite import, export and replay (label=%s)", async withLabel => {
    db = await resetStorage();
    const original = publicPack();
    const input = statePackSchema.parse({ ...original, coverage: { ...original.coverage,
      localTopics: [{ ...declaration, ...(withLabel ? { label } : {}) }] } });
    const expected = canonicalJson(immutablePack(input));
    const options = { apply: true, databaseUrl: "postgresql://localhost/isolated-label-fixture", importedBy: actorId, connect: async () => db! };
    await importStatePack(input, options);
    const stored = (await db.query<{ pack: model.StatePack; content_hash: string }>("SELECT pack,content_hash FROM state_pack_releases")).rows;
    expect(stored).toHaveLength(1);
    expect(canonicalJson(stored[0].pack)).toBe(expected);
    expect(stored[0].content_hash).toBe(digest(immutablePack(input)));
    const loaded = await readImportedPacks(db);
    expect(loaded).toHaveLength(1);
    const exported = JSON.stringify(immutablePack(loaded[0]));
    const roundTrip = statePackSchema.parse(JSON.parse(exported));
    expect(canonicalJson(roundTrip)).toBe(expected);
    expect(roundTrip.rules.map(ruleContentHash)).toEqual(original.rules.map(ruleContentHash));
    expect(roundTrip.coverage.localTopics).toEqual([{ ...declaration, ...(withLabel ? { label } : {}) }]);
    if (!withLabel) expect(roundTrip.coverage.localTopics?.[0]).not.toHaveProperty("label");
    const replay = await importStatePack(roundTrip, options);
    expect(Object.values(replay.inserts).every(count => count === 0)).toBe(true);
    expect((await db.query("SELECT pack,content_hash FROM state_pack_releases")).rows).toEqual(stored);
    // Existing independently pinned pre-label public fixture hash, not recomputed
    // from a modified expectation; absence still means no declaration/default.
    expect(digest(immutablePack(original))).toBe("c3d77f87d0b6545c105a95a39346870f3886f42eb740a17ca59882c4dd27c45c");
  });
});
