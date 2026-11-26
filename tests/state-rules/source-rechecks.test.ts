import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import * as api from "../../lib/state-rules/ai";
import { ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { ruleReviewError } from "../../lib/copy/state-rules";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { resetStorage } from "./storage-fixtures";
import { actorId } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { changeSource, oldSourceText, sourceChangeFixture } from "./source-change-fixtures";

const env = { RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_MONTHLY_BUDGET_USD: "1" };
describe("docs/specs/state-rules.md: internal source rechecks use existing AI gates", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { vi.useRealTimers(); await db?.close(); });
  async function prepared() {
    const f = await sourceChangeFixture(db);
    expect((await changeSource(db, f)).result.status).toBe("success");
    const item = (await db.query<{ id: string; revision: number; candidate: Rule }>("SELECT id,revision,candidate FROM rule_review_items WHERE cause='candidate'")).rows[0];
    expect(item).toBeDefined();
    const ai = new MemoryRuleAI({ candidate: item.candidate, result: "pass", findings: [], path: "anthropic_zdr" });
    return { ...f, item, ai };
  }

  it("checks once without an owner identity and never confirms or resolves the source warning", async () => {
    const f = await prepared();
    expect(api.runQueuedSourceRechecks).toBeTypeOf("function");
    const status = (await db.query("SELECT * FROM rule_status_projection")).rows;
    const warnings = (await db.query("SELECT * FROM rule_review_items WHERE cause='source_changed'")).rows;
    expect(await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date(), maxChecks: 1 })).toMatchObject({ attempted: 1, checked: 1 });
    expect(f.ai.calls.map(call => call.stage)).toEqual(["check"]);
    expect((await db.query("SELECT budget_bucket FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([{ budget_bucket: "monthly" }]);
    expect((await db.query("SELECT result,review_item_id FROM rule_checks")).rows).toEqual([{ result: "pass", review_item_id: f.item.id }]);
    expect((await db.query("SELECT * FROM rule_status_projection")).rows).toEqual(status);
    expect((await db.query("SELECT * FROM rule_review_items WHERE cause='source_changed'")).rows).toEqual(warnings);
    expect((await db.query("SELECT version FROM state_rule_versions")).rows).toEqual([{ version: 1 }]);
    await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date() });
    expect(f.ai.calls).toHaveLength(1);
  });

  it("keeps the candidate visible with zero reservations and provider calls when any live gate is closed", async () => {
    const f = await prepared();
    expect(api.runQueuedSourceRechecks).toBeTypeOf("function");
    for (const blocked of [{}, { ...env, RULES_LIVE_ENABLED: "false" }, { ...env, ANTHROPIC_API_KEY: "" }, { ...env, RULES_AI_MONTHLY_BUDGET_USD: "0" }, { ...env, RULES_AI_MONTHLY_BUDGET_USD: "0.01" }, { ...env, RULES_AI_RETENTION_VERIFIED: "false" }, { ...env, RULES_AI_RETENTION_PATH: "gateway_zdr", AI_GATEWAY_API_KEY: "fixture" }]) {
      await api.runQueuedSourceRechecks(db, { env: blocked, ai: f.ai, now: new Date() });
    }
    expect(f.ai.calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([]);
    expect((await db.query("SELECT state FROM rule_review_items WHERE id=$1", [f.item.id])).rows).toEqual([{ state: "pending" }]);
  });

  it.each(["material_edit", "parent_retired", "missing_marker"])("refuses %s before dispatch", async mode => {
    const f = await prepared();
    expect(api.runQueuedSourceRechecks).toBeTypeOf("function");
    if (mode === "material_edit") {
      const changed = { ...f.item.candidate, statement: "Owner prepared different content" };
      await db.query("UPDATE rule_review_items SET candidate=$2,content_hash=$3,revision=revision+1 WHERE id=$1", [f.item.id, JSON.stringify(changed), ruleContentHash(changed)]);
    } else if (mode === "parent_retired") await db.query("UPDATE rule_status_projection SET status='retired',revision=revision+1");
    else await db.query("UPDATE rule_review_items SET context=context-'origin' WHERE id=$1", [f.item.id]);
    await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date() });
    expect(f.ai.calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([]);
  });

  it.each(["dependency", "parent_status"])("rejects an in-flight pass after %s changes", async mode => {
    const f = await prepared();
    expect(api.runQueuedSourceRechecks).toBeTypeOf("function");
    const check = f.ai.check.bind(f.ai);
    f.ai.check = async (...args) => {
      if (mode === "dependency") await db.query("UPDATE rule_sources SET health='failed' WHERE source_id=$1", [f.sourceId]);
      else await db.query("UPDATE rule_status_projection SET status='retired',revision=revision+1");
      return check(...args);
    };
    await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date() });
    expect(f.ai.calls).toHaveLength(1);
    expect((await db.query("SELECT result FROM rule_checks")).rows).toEqual([{ result: "failure" }]);
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: mode === "dependency" ? "needs-re-check" : "retired" }]);
  });

  it("preserves public owner authorization for the same queued candidate", async () => {
    const f = await prepared();
    expect(await api.checkRule(db, { userId: "not-owner", email: "not-owner@example.invalid" }, { requestId: crypto.randomUUID(), itemId: f.item.id, expectedRevision: f.item.revision, budgetBucket: "monthly" }, env, f.ai)).toEqual({ ok: false, code: "not_found" });
    expect(f.ai.calls).toEqual([]);
  });

  it("does not let an older source transition starve the current candidate in a bounded queue", async () => {
    const f = await prepared();
    expect((await changeSource(db, f, oldSourceText + "\n\nA second changed public paragraph.")).result.status).toBe("success");
    expect(await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date(), maxChecks: 1 })).toMatchObject({ checked: 1 });
    expect(f.ai.calls).toHaveLength(1);
    expect(f.ai.calls[0]).toMatchObject({ stage: "check", candidate: { version: 3 } });
  });

  it("does not dispatch a previously queued candidate after its additional July check was missed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-06-30T12:00:00Z"));
    const f = await prepared();
    vi.setSystemTime(new Date("2027-07-02T12:00:00Z"));
    await api.runQueuedSourceRechecks(db, { env, ai: f.ai, now: new Date() });
    expect(f.ai.calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([]);
  });

  it("advances a bounded persisted scan past multiple current-parent candidates with unavailable dependencies", async () => {
    const f = await sourceChangeFixture(db, true);
    const healthyId = "TX.zzz.current";
    const pack = { ...f.pack, release: 2, rules: [{ ...f.rule, version: 2 }, { ...f.rule, ruleId: healthyId, citations: [f.rule.citations[0]] }] };
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/test", importedBy: actorId, connect: async () => db });
    expect((await changeSource(db, f)).result.status).toBe("success");
    await db.query("UPDATE rule_sources SET health='failed' WHERE source_id='other-public-source'");
    // Preserve sub-millisecond precision in the persisted seek position. The
    // parents remain current: only their secondary dependency became unusable.
    await db.query(`UPDATE rule_review_items SET created_at=CASE
      WHEN rule_id=$1 THEN '2020-01-03T00:00:00.123456Z'::timestamptz
      WHEN context#>>'{recheck,parentVersion}'='1' THEN '2020-01-01T00:00:00.123456Z'::timestamptz
      ELSE '2020-01-02T00:00:00.123456Z'::timestamptz END WHERE cause='candidate'`, [healthyId]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='candidate'")).rows).toHaveLength(3);
    const ai = new MemoryRuleAI({ candidate: pack.rules[1], result: "pass", findings: [], path: "anthropic_zdr" });
    const outcomes = [];
    for (let invocation = 0; invocation < 3; invocation++) {
      const result = await api.runQueuedSourceRechecks(db, { env, ai, now: new Date(), maxChecks: 1 });
      expect(result.attempted).toBeLessThanOrEqual(1);
      outcomes.push(result.checked);
    }
    expect(outcomes).toEqual([0, 0, 1]);
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0]).toMatchObject({ stage: "check", candidate: { ruleId: healthyId } });
    expect((await db.query("SELECT state FROM rule_review_items WHERE cause='candidate'")).rows).toEqual([{ state: "pending" }, { state: "pending" }, { state: "pending" }]);
    await db.query("UPDATE rule_sources SET health='healthy' WHERE source_id='other-public-source'");
    for (let invocation = 0; invocation < 2; invocation++) {
      expect(await api.runQueuedSourceRechecks(db, { env, ai, now: new Date(), maxChecks: 1 })).toMatchObject({ attempted: 1, checked: 1 });
    }
    expect(ai.calls).toHaveLength(3);
    expect((await db.query("SELECT state FROM rule_review_items WHERE cause='source_changed'")).rows).toEqual([{ state: "pending" }, { state: "pending" }, { state: "pending" }]);
  });

  it("allocates retargeting after an existing owner draft without overwriting that draft", async () => {
    const f = await sourceChangeFixture(db);
    const candidate: Rule = { ...f.rule, version: 2, status: "AI-drafted", reviewer: null, lastVerifiedAt: null };
    const ai = new MemoryRuleAI({ candidate, result: "pass", findings: [], path: "anthropic_zdr" });
    const drafted = await api.draftRule(db, { userId: actorId, email: "owner@example.invalid" }, {
      requestId: crypto.randomUUID(), brief: { ruleId: candidate.ruleId, version: candidate.version, state: candidate.scope.state, topic: candidate.topic, phase: candidate.phase, askRole: candidate.askRole, effectKind: candidate.effect.kind, facts: f.pack.facts },
      selections: [{ sourceId: f.sourceId, snapshotHash: candidate.citations[0].snapshotHash, firstParagraph: 1, lastParagraph: 1 }], budgetBucket: "monthly",
    }, { ...env, RULES_ADMIN_EMAIL: "owner@example.invalid" }, ai);
    expect(drafted).toMatchObject({ ok: true });
    if (!drafted.ok || !drafted.itemId) throw new Error("Owner draft was not persisted");
    const ownerDraft = (await db.query("SELECT * FROM rule_review_items WHERE id=$1", [drafted.itemId])).rows;
    expect((await changeSource(db, f)).result.status).toBe("success");
    expect((await db.query("SELECT * FROM rule_review_items WHERE id=$1", [drafted.itemId])).rows).toEqual(ownerDraft);
    expect((await db.query("SELECT version,context->>'origin' AS origin FROM rule_review_items WHERE cause='candidate' ORDER BY version")).rows).toEqual([{ version: 2, origin: null }, { version: 3, origin: "recheck" }]);
    expect((await db.query("SELECT version FROM state_rule_versions")).rows).toEqual([{ version: 1 }]);
    expect(ai.calls.map(call => call.stage)).toEqual(["draft"]);
  });

  it.each(["pending", "resolved"])("reserves only a pending recheck version against an owner draft: %s", async state => {
    const f = await prepared(), candidate = f.item.candidate;
    await db.query("UPDATE rule_review_items SET state=$2 WHERE id=$1", [f.item.id, state]);
    const before = (await db.query("SELECT * FROM rule_review_items WHERE id=$1", [f.item.id])).rows;
    const result = await api.draftRule(db, { userId: actorId, email: "owner@example.invalid" }, {
      requestId: crypto.randomUUID(), brief: { ruleId: candidate.ruleId, version: candidate.version, state: candidate.scope.state, topic: candidate.topic, phase: candidate.phase, askRole: candidate.askRole, effectKind: candidate.effect.kind, facts: f.pack.facts },
      selections: [{ sourceId: f.sourceId, snapshotHash: candidate.citations[0].snapshotHash, firstParagraph: 1, lastParagraph: 1 }], budgetBucket: "monthly",
    }, { ...env, RULES_ADMIN_EMAIL: "owner@example.invalid" }, f.ai);
    expect(result).toMatchObject(state === "pending" ? { ok: false, code: "version_exists" } : { ok: true });
    expect(f.ai.calls).toHaveLength(state === "pending" ? 0 : 1);
    expect((await db.query("SELECT id FROM rule_usage WHERE provider='rule_ai'")).rows).toHaveLength(state === "pending" ? 0 : 1);
    expect((await db.query("SELECT * FROM rule_review_items WHERE id=$1", [f.item.id])).rows).toEqual(before);
  });

  it("rejects an in-flight owner draft when a recheck reserves its version before commit", async () => {
    const f = await prepared(), candidate = { ...f.item.candidate, version: 3 };
    const ai = new MemoryRuleAI({ candidate, result: "pass", findings: [], path: "anthropic_zdr" });
    const draft = ai.draft.bind(ai);
    ai.draft = async (...args) => {
      await db.query(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash)
        SELECT rule_id,3,'candidate','inflight-recheck-reservation',$2,context,$3 FROM rule_review_items WHERE id=$1`, [f.item.id, JSON.stringify(candidate), ruleContentHash(candidate)]);
      return draft(...args);
    };
    expect(await api.draftRule(db, { userId: actorId, email: "owner@example.invalid" }, {
      requestId: crypto.randomUUID(), brief: { ruleId: candidate.ruleId, version: candidate.version, state: candidate.scope.state, topic: candidate.topic, phase: candidate.phase, askRole: candidate.askRole, effectKind: candidate.effect.kind, facts: f.pack.facts },
      selections: [{ sourceId: f.sourceId, snapshotHash: candidate.citations[0].snapshotHash, firstParagraph: 1, lastParagraph: 1 }], budgetBucket: "monthly",
    }, { ...env, RULES_ADMIN_EMAIL: "owner@example.invalid" }, ai)).toMatchObject({ ok: false, code: "version_taken" });
    expect(ai.calls).toHaveLength(1);
    expect((await db.query("SELECT context->>'origin' AS origin FROM rule_review_items WHERE cause='candidate' AND version=3")).rows).toEqual([{ origin: "recheck" }]);
    expect((await db.query("SELECT version FROM state_rule_versions")).rows).toEqual([{ version: 1 }]);
    expect((await db.query("SELECT j.error_code,j.state,u.actual_input_tokens,u.actual_output_tokens,u.actual_cost_micros,u.settled_at IS NOT NULL AS settled FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.job_type='rule_ai_draft'")).rows).toEqual([{ error_code: "version_taken", state: "failed", actual_input_tokens: 1, actual_output_tokens: 1, actual_cost_micros: 12, settled: true }]);
    expect((await db.query("SELECT cause,context->>'kind' AS kind FROM rule_review_items WHERE cause='version_taken'")).rows).toEqual([{ cause: "version_taken", kind: "operational" }]);
    expect(ruleReviewError("version_taken")).toBe("This version was taken while the draft was running. Use a new version and draft again. The completed provider attempt remains billed.");
  });
});
