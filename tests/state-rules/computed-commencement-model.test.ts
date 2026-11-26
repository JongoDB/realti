import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import * as model from "../../lib/state-rules/model";
import { immutablePack, importStatePack, readImportedPacks } from "../../lib/state-rules/packs";
import { validateRuleDateEvidence } from "../../lib/state-rules/review-evidence";
import { computedFixture } from "./computed-commencement-fixtures";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

function legacyFixture() {
  const f = computedFixture();
  const { computedCommencement, ...rule } = f.rule;
  return { ...f, rule, metadata: computedCommencement, pack: { ...f.pack, rules: [rule] } };
}
const digest = (value: unknown) => createHash("sha256").update(model.canonicalJson(value)).digest("hex");

describe("docs/specs/state-rules.md — strict optional computed commencement model (RLT-173)", () => {
  it("accepts explicit synthetic commencement metadata without rewriting its citation pins", () => {
    const f = computedFixture(), result = model.statePackSchema.safeParse(f.pack);
    expect(result.success).toBe(true);
    if (!result.success) throw result.error;
    expect(result.data.rules[0]).toHaveProperty("computedCommencement", f.rule.computedCommencement);
    expect(result.data.rules[0].citations).toEqual([f.approval, f.delay, f.authority]);
    expect(model.canonicalJson(result.data)).toBe(model.canonicalJson(f.pack));
  });

  it("exports the shared strict metadata schema", () => {
    const form = computedFixture().rule.computedCommencement;
    expect(model.computedCommencementSchema).toBeDefined();
    expect(model.computedCommencementSchema.parse(form)).toEqual(form);
  });

  it.each([1, 3660])("accepts the structural day-count boundary %i without doing the arithmetic in the model", days => {
    const { rule } = computedFixture();
    expect(model.ruleSchema.safeParse({ ...rule, computedCommencement: { ...rule.computedCommencement, days } }).success).toBe(true);
  });

  it.each([0, -1, 3661, 1.5, "60", null, Number.NaN, Number.POSITIVE_INFINITY])("rejects invalid day counts (%s)", days => {
    const { rule } = computedFixture();
    expect(model.ruleSchema.safeParse({ ...rule, computedCommencement: { ...rule.computedCommencement, days } }).success).toBe(false);
  });

  it.each(["approval", "delay", "authority"] as const)("requires the exact %s pin to be an ordinary rule citation", key => {
    const { rule } = computedFixture();
    const pin = key === "authority" ? rule.computedCommencement.countingRule.authority : rule.computedCommencement[key];
    const without = { ...rule, citations: rule.citations.filter(item => model.canonicalJson(item) !== model.canonicalJson(pin)) };
    expect(model.ruleSchema.safeParse(without).success).toBe(false);
    const changed = structuredClone(rule.computedCommencement);
    const target = key === "authority" ? changed.countingRule.authority : changed[key];
    target.locator.section += " changed";
    expect(model.ruleSchema.safeParse({ ...rule, computedCommencement: changed }).success).toBe(false);
  });

  it.each(["source", "snapshot"] as const)("rejects mixed-enactment %s pins even when both are ordinary citations", difference => {
    const { rule } = computedFixture();
    const delay = { ...rule.computedCommencement.delay, ...(difference === "source" ? { sourceId: "other-enactment" } : { snapshotHash: "a".repeat(64) }) };
    expect(model.ruleSchema.safeParse({ ...rule, citations: [...rule.citations, delay], computedCommencement: { ...rule.computedCommencement, delay } }).success).toBe(false);
  });

  it("requires the explicit counting state to match the rule state and a non-null effective start", () => {
    const { rule } = computedFixture();
    expect(model.ruleSchema.safeParse({ ...rule, effectiveFrom: null }).success).toBe(false);
    expect(model.ruleSchema.safeParse({ ...rule, computedCommencement: { ...rule.computedCommencement, countingRule: { ...rule.computedCommencement.countingRule, state: "MD" } } }).success).toBe(false);
  });

  it("rejects null, omitted required members, unsupported modes and extra fields at every metadata level", () => {
    const { rule } = computedFixture(), form = rule.computedCommencement;
    const { approval, ...missingApproval } = form;
    const { delay, ...missingDelay } = form;
    const { authority, ...missingAuthority } = form.countingRule;
    const { state, ...missingState } = form.countingRule;
    const { mode, ...missingMode } = form.countingRule;
    // Destructured values also establish that the positive fixture supplies all
    // three citations, the state and the mode rather than relying on defaults.
    expect([approval, delay, authority, state, mode].every(Boolean)).toBe(true);
    for (const computedCommencement of [
      null, {}, missingApproval, missingDelay,
      { ...form, countingRule: missingAuthority }, { ...form, countingRule: missingState }, { ...form, countingRule: missingMode },
      { ...form, approvalDate: "2024-10-02" }, { ...form, approval: { ...form.approval, inferred: true } },
      { ...form, countingRule: { ...form.countingRule, zone: "America/New_York" } },
      { ...form, countingRule: { ...form.countingRule, mode: "business_days" } },
      { ...form, countingRule: { ...form.countingRule, state: "ZZ" } },
    ]) expect(model.ruleSchema.safeParse({ ...rule, computedCommencement }).success).toBe(false);
  });

  it("preserves omitted fields and both pre-extension legacy hashes byte for byte", () => {
    const { pack } = legacyFixture(), parsed = model.statePackSchema.parse(pack);
    expect(Object.hasOwn(parsed.rules[0], "computedCommencement")).toBe(false);
    expect(model.canonicalJson(parsed)).toBe(model.canonicalJson(pack));
    // Captured before any RLT-173 model edit; see the baseline evidence log.
    expect(model.ruleContentHash(parsed.rules[0])).toBe("71e623b2de315f5d3bdbb3d2da8a29aa2a159bfdf196f9983c8e5a735db6dac4");
    expect(digest(immutablePack(parsed))).toBe("e4fd4f9d7423ea10b26f4a2ff8acbdad4a443c8344e2741d9ae3f54965da57be");
  });

  it("treats commencement metadata as immutable content and rejects it in the older strict reader", () => {
    const f = computedFixture(), legacy = legacyFixture();
    const parsed = model.statePackSchema.parse(f.pack);
    expect(model.ruleContentHash(parsed.rules[0])).not.toBe(model.ruleContentHash(model.ruleSchema.parse(legacy.rule)));
    expect(digest(immutablePack(parsed))).not.toBe(digest(immutablePack(model.statePackSchema.parse(legacy.pack))));
    // Reconstruct the prior strict field shape. Existing field schemas remain
    // unchanged; refinements cannot make an unknown top-level field acceptable.
    const oldReader = z.strictObject(Object.fromEntries(Object.entries(model.ruleSchema.shape).filter(([key]) => key !== "computedCommencement")));
    expect(oldReader.safeParse(legacy.rule).success).toBe(true);
    expect(oldReader.safeParse(f.rule).success).toBe(false);
  });
});

describe("docs/specs/state-rules.md — isolated immutable storage, without granting commencement authority", () => {
  let db: PGlite | undefined;
  afterEach(async () => { await db?.close(); db = undefined; });

  it.each([false, true])("round-trips the optional field=%s through real dry-run, import, export and replay without any checks or confirmation", async included => {
    db = await resetStorage();
    const client = db, pack = publicPack();
    // This is an UNCHECKED storage-only candidate. All pins are the existing
    // TREC citation, which establishes neither an approval nor counting law.
    // Never change source rights/synthetic flags to disguise synthetic evidence.
    const existing = structuredClone(pack.rules[0].citations[0]);
    const rule = { ...pack.rules[0], effectiveFrom: "2024-12-01", ...(included ? { computedCommencement: {
      approval: existing, delay: existing, days: 60, countingRule: { state: "TX", authority: existing, mode: "calendar_exclude_first_include_last" },
    } } : {}) };
    const input = model.statePackSchema.parse({ ...pack, rules: [rule] });
    expect(validateRuleDateEvidence(input.rules[0], pack.sources.flatMap(source => source.snapshots.map(snapshot => snapshot.text)))).toBe(false);
    const before = digest(immutablePack(input));
    expect(await importStatePack(input)).toMatchObject({ mode: "dry-run", databaseChecked: false, conflicts: [] });
    const apply = () => importStatePack(input, { apply: true, databaseUrl: "postgresql://localhost/isolated-computed-model", importedBy: actorId, connect: async () => client });
    expect((await apply()).conflicts).toEqual([]);
    const exported = await readImportedPacks(client);
    expect(exported).toHaveLength(1);
    expect(digest(immutablePack(exported[0]))).toBe(before);
    expect(Object.hasOwn(exported[0].rules[0], "computedCommencement")).toBe(included);
    expect(model.canonicalJson(model.statePackSchema.parse(JSON.parse(JSON.stringify(exported[0]))))).toBe(model.canonicalJson(immutablePack(input)));
    expect((await apply()).inserts.state_pack_releases).toBe(0);
    expect((await client.query("SELECT content_hash FROM state_pack_releases")).rows).toEqual([{ content_hash: before }]);
    expect((await client.query("SELECT result FROM rule_checks")).rows).toEqual([]);
    expect((await client.query("SELECT next_status FROM rule_status_events WHERE next_status='Confirmed'")).rows).toEqual([]);
    expect((await client.query("SELECT DISTINCT status FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted" }]);
  });

  it.each([false, true])("continues to deny synthetic fixture import when metadata is present=%s", async included => {
    const input = included ? computedFixture().pack : legacyFixture().pack;
    await expect(importStatePack(input)).rejects.toThrow(/fixture/i);
  });
});
