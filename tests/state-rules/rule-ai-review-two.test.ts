import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { AIError } from "../../lib/state-rules/ai-types";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { hashText, ruleSchema, type Rule } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { checkRule, closeInitialDrafting, draftRule, retryRuleAI, settleRuleAICost } from "../../lib/state-rules/ai";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
const quote = "Ask your agent to review the public notice.";
function packFixture() {
  const pack = publicPack();
  const text = quote + "\n\nA second public paragraph.";
  const snapshot = pack.sources[0].snapshots[0];
  snapshot.text = text; snapshot.hash = hashText(text);
  pack.rules[0].citations = [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, quote, locator: { section: "paragraphs 1-1", page: null } }];
  pack.rules[0].appliesWhen = { eq: ["home.state", "TX"] };
  return pack;
}
function candidate(id = "PA.notice.1"): Rule {
  return { ...packFixture().rules[0], ruleId: id, scope: { state: "PA" }, appliesWhen: { eq: ["home.state", "PA"] }, statement: quote, reason: "Review the public explanation.", authorityKind: "explanation" };
}
function input(rule = candidate(), budgetBucket: "initial" | "monthly" = "initial") {
  return { requestId: crypto.randomUUID(), brief: { ruleId: rule.ruleId, version: rule.version, state: rule.scope.state, topic: rule.topic, phase: rule.phase, askRole: rule.askRole, effectKind: rule.effect.kind, facts: [] }, selections: [{ sourceId: rule.citations[0].sourceId, snapshotHash: rule.citations[0].snapshotHash, firstParagraph: 1, lastParagraph: 1 }], budgetBucket };
}
const fake = (rule = candidate()) => new MemoryRuleAI({ candidate: rule, result: "pass", findings: [], path: "anthropic_zdr" });
function failing(stage: "draft" | "check", code: "timeout" | "provider_denied" = "provider_denied") {
  const ai = fake(); let calls = 0;
  ai[stage] = async () => { calls++; throw new AIError(code); };
  return { ai, calls: () => calls };
}
async function latestJob(db: PGlite) {
  return (await db.query<{ id: string }>("SELECT id FROM rule_jobs ORDER BY attempts DESC,created_at DESC LIMIT 1")).rows[0].id;
}

describe("docs/specs/state-rules.md: review two version identity and initial allowance recovery", () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(packFixture(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");
  });
  afterEach(async () => { await db?.close(); });

  it("A1 refuses a loaded rule/version before provider I/O or a reservation and preserves public status", async () => {
    const loaded = packFixture().rules[0]; const ai = fake(loaded);
    const before = (await db.query("SELECT * FROM rule_status_projection")).rows;
    expect(await draftRule(db, actor, input(loaded, "monthly"), env, ai)).toEqual({ ok: false, code: "version_exists" });
    expect(ai.calls).toEqual([]);
    for (const table of ["rule_jobs", "rule_usage", "rule_checks", "rule_review_items"]) expect((await db.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    expect((await db.query("SELECT * FROM rule_status_projection")).rows).toEqual(before);
  });

  it("A1 permits a new version of the same loaded stable rule ID on the monthly allowance", async () => {
    const rule = { ...packFixture().rules[0], version: 2 }; const ai = fake(rule);
    expect(await draftRule(db, actor, input(rule, "monthly"), env, ai)).toMatchObject({ ok: true, result: "drafted" });
    expect(ai.calls).toHaveLength(1);
  });

  it.each(["closed", "exhausted"] as const)("minor1 monthly draft takes over a settled failed initial attempt when initial is %s", async (reason) => {
    const failure = failing("draft");
    expect(await draftRule(db, actor, input(), env, failure.ai)).toMatchObject({ ok: false, code: "provider_denied" });
    const firstJob = await latestJob(db);
    const firstBilling = (await db.query("SELECT * FROM rule_usage WHERE job_id=$1", [firstJob])).rows;
    const blockedEnv = reason === "exhausted" ? { ...env, RULES_AI_INITIAL_BUDGET_USD: "0.000001" } : env;
    if (reason === "closed") await closeInitialDrafting(db, actor, { state: "PA", reason: "Initial drafting is complete." }, env);
    expect(await retryRuleAI(db, actor, { jobId: firstJob }, blockedEnv, fake())).toMatchObject({ ok: false, code: reason === "closed" ? "allowance_scope" : "budget_exhausted" });
    expect(await draftRule(db, actor, input(candidate(), "monthly"), blockedEnv, fake())).toMatchObject({ ok: true, result: "drafted" });
    expect((await db.query("SELECT attempts FROM rule_jobs ORDER BY attempts")).rows).toEqual([{ attempts: 1 }, { attempts: 2 }]);
    expect((await db.query<{ budget_bucket: string }>("SELECT budget_bucket FROM rule_usage ORDER BY reserved_at,job_id")).rows.map(r => r.budget_bucket).sort()).toEqual(["initial", "monthly"]);
    expect((await db.query("SELECT * FROM rule_usage WHERE job_id=$1", [firstJob])).rows).toEqual(firstBilling);
  });

  it("minor1 allows a fresh monthly check takeover of the same failed initial logical check", async () => {
    const drafted = await draftRule(db, actor, input(), env, fake());
    if (!drafted.ok || !drafted.itemId) throw new Error("draft missing");
    const check = { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "initial" as const };
    expect(await checkRule(db, actor, check, env, failing("check").ai)).toMatchObject({ ok: false, code: "provider_denied" });
    await closeInitialDrafting(db, actor, { state: "PA", reason: "Initial drafting is complete." }, env);
    expect(await checkRule(db, actor, { ...check, requestId: crypto.randomUUID(), budgetBucket: "monthly" }, env, fake())).toMatchObject({ ok: true, result: "pass" });
    expect((await db.query("SELECT attempts FROM rule_jobs WHERE job_type='rule_ai_check' ORDER BY attempts")).rows).toEqual([{ attempts: 1 }, { attempts: 2 }]);
  });

  it("minor1 inherits the max3 cap across allowances and keeps monthly retries explicit", async () => {
    const failure = failing("draft");
    await draftRule(db, actor, input(), env, failure.ai);
    await closeInitialDrafting(db, actor, { state: "PA", reason: "Complete." }, env);
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, failure.ai)).toMatchObject({ ok: false, code: "provider_denied" });
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, failure.ai)).toMatchObject({ ok: false, code: "already_attempted" });
    const monthlyJob = await latestJob(db);
    expect(await retryRuleAI(db, actor, { jobId: monthlyJob }, env, failure.ai)).toMatchObject({ ok: false, code: "provider_denied" });
    expect(await retryRuleAI(db, actor, { jobId: await latestJob(db) }, env, failure.ai)).toMatchObject({ ok: false, code: "attempt_limit" });
    expect(failure.calls()).toBe(3);
    expect((await db.query("SELECT attempts,left(idempotency_key,64) AS hash FROM rule_jobs ORDER BY attempts")).rows).toEqual([1, 2, 3].map(attempts => ({ attempts, hash: expect.stringMatching(/^[a-f0-9]{64}$/) })));
    expect(new Set((await db.query<{ hash: string }>("SELECT left(idempotency_key,64) AS hash FROM rule_jobs")).rows.map(r => r.hash)).size).toBe(1);
  });

  it("minor1 never takes over unknown billing until explicit settlement", async () => {
    const failure = failing("draft", "timeout");
    await draftRule(db, actor, input(), env, failure.ai);
    const jobId = await latestJob(db);
    const ai = fake();
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, ai)).toMatchObject({ ok: false, code: "already_attempted" });
    expect(await retryRuleAI(db, actor, { jobId }, env, ai)).toMatchObject({ ok: false, code: "billing_unsettled" });
    expect(ai.calls).toEqual([]);
    expect(await settleRuleAICost(db, actor, { jobId, actualCostMicros: 0 }, env)).toEqual({ ok: true });
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, ai)).toMatchObject({ ok: true, result: "drafted" });
  });

  it("minor1 never takes over succeeded initial work", async () => {
    await draftRule(db, actor, input(), env, fake());
    const ai = fake();
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, ai)).toMatchObject({ ok: false, code: "already_attempted" });
    expect(ai.calls).toEqual([]);
  });

  it("minor1 cannot reset three exhausted initial attempts by choosing monthly", async () => {
    const failure = failing("draft");
    await draftRule(db, actor, input(), env, failure.ai);
    for (let attempt = 2; attempt <= 3; attempt++) {
      expect(await retryRuleAI(db, actor, { jobId: await latestJob(db) }, env, failure.ai)).toMatchObject({ ok: false, code: "provider_denied" });
    }
    expect(await draftRule(db, actor, input(candidate(), "monthly"), env, failure.ai)).toEqual({ ok: false, code: "attempt_limit" });
    expect(failure.calls()).toBe(3);
    expect((await db.query("SELECT * FROM rule_usage")).rows).toHaveLength(3);
  });

  it("minor1 cannot take over an initial attempt while its provider call holds the lease", async () => {
    const ai = fake(); const original = ai.draft.bind(ai);
    let started!: () => void; let release!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    ai.draft = async (...args) => { started(); await held; return original(...args); };
    const pending = draftRule(db, actor, input(), env, ai);
    await entered;
    try {
      const monthly = fake();
      expect(await draftRule(db, actor, input(candidate(), "monthly"), env, monthly)).toEqual({ ok: false, code: "already_attempted" });
      expect(monthly.calls).toEqual([]);
      expect((await db.query("SELECT * FROM rule_usage")).rows).toHaveLength(1);
    } finally { release(); await pending; }
  });

  it("minor6 uses a schema-rejected close key without colliding with the real initial.PA rule", async () => {
    expect(await closeInitialDrafting(db, actor, { state: "PA", reason: "Complete." }, env)).toEqual({ ok: true });
    const marker = (await db.query<{ rule_id: string }>("SELECT rule_id FROM rule_review_items WHERE cause='initial_drafting_closed'")).rows[0];
    expect(marker.rule_id).toBe("$initial:PA");
    expect(ruleSchema.safeParse({ ...candidate(), ruleId: marker.rule_id }).success).toBe(false);
    expect((await db.query("SELECT id FROM rule_review_items WHERE rule_id='initial.PA'")).rows).toEqual([]);
    const rule = candidate("initial.PA");
    expect(await draftRule(db, actor, input(rule, "monthly"), env, fake(rule))).toMatchObject({ ok: true });
  });
});
