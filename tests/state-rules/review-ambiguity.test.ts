import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { hashText, ruleContentHash } from "../../lib/state-rules/model";
import { importStatePack, readImportedRuleState } from "../../lib/state-rules/packs";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { checkRule } from "../../lib/state-rules/ai";
import { confirmRule, exportRuleCandidate } from "../../lib/state-rules/review";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
const now = new Date("2026-11-25T12:00:00Z");
const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_MONTHLY_BUDGET_USD: "20" };
describe("docs/specs/state-rules.md: ambiguous legal-section quotes", () => {
  let db: PGlite;
  beforeEach(async () => { vi.useFakeTimers({toFake:["Date"]}); vi.setSystemTime(now); db = await resetStorage(); });
  afterEach(async () => { await db?.close(); vi.useRealTimers(); });
  async function fixture(repeated: boolean, section = "§5A") {
    const pack = publicPack();
    const text = [repeated ? "Exact quote." : "Other preliminary rule.", "Wrong unrelated exception.", "§5A Correct section.", "Exact quote.", "Correct exception."].join("\n\n");
    const snapshot = pack.sources[0].snapshots[0];
    snapshot.text = text; snapshot.hash = hashText(text);
    const rule = pack.rules[0];
    rule.citations = [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, quote: "Exact quote.", locator: { section, page: null } }];
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2", [now, new Date(+now + 86400000)]);
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',$1,$1,'allowed' FROM rule_source_snapshots", [now]);
    const ai = new MemoryRuleAI({ candidate: rule, result: "pass", findings: [], path: "anthropic_zdr" });
    return { pack, rule, ai };
  }
  it("queues ambiguous_quote before any provider call or reservation and retains an existing public pass", async () => {
    const { pack, rule, ai } = await fixture(true);
    const evidence = await evidenceForRule(db, rule, pack, now);
    if (!evidence.ok) throw new Error(evidence.code);
    await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,checked_at) VALUES($1,1,'check',$2,$3,'pass',$4)", [rule.ruleId, ruleContentHash(rule), evidence.evidenceHash, now]);
    expect(await confirmRule(db, actor, { ruleId: rule.ruleId, version: 1, expectedRevision: 1, basis: "Prior independently reviewed public evidence." }, env, now)).toMatchObject({ ok: true });
    const before = await readImportedRuleState(db);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: rule.ruleId, version: 1, expectedRevision: 2, budgetBucket: "monthly" }, env, ai, now)).toEqual({ ok: false, code: "ambiguous_quote" });
    expect(ai.calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toEqual([]);
    expect((await db.query("SELECT id FROM rule_jobs")).rows).toEqual([]);
    const after = await readImportedRuleState(db);
    expect(after).toEqual(before);
    expect((await db.query("SELECT cause,context->>'kind' AS kind FROM rule_review_items")).rows).toEqual([{ cause: "ambiguous_quote", kind: "operational" }]);
    const root = (await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,1,'candidate','old-candidate',$2,$3,$4) RETURNING id", [rule.ruleId, JSON.stringify(rule), JSON.stringify(pack), ruleContentHash(rule)])).rows[0].id;
    expect(await exportRuleCandidate(db, actor, { itemId: root, expectedRevision: 1, release: 2 }, env, now)).toMatchObject({ ok: true });
  });
  it("checks a unique quote under §5A normally", async () => {
    const { rule, ai } = await fixture(false);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: rule.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai, now)).toMatchObject({ ok: true, result: "pass" });
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0].stage === "check" && ai.calls[0].quotedEvidence[0].text).toContain("Correct exception.");
  });
  it("does not interpret a legal locator named Paragraph 2 as the drafter's exact paragraph-range format", async () => {
    const { pack, rule } = await fixture(true, "Paragraph 2");
    expect(await evidenceForRule(db, rule, pack, now, { rejectAmbiguousQuote: true })).toMatchObject({ ok: false, code: "ambiguous_quote" });
    rule.citations[0].locator.section = "paragraphs 4-4";
    const result = await evidenceForRule(db, rule, pack, now, { rejectAmbiguousQuote: true });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    expect(result.sections[0].text).not.toContain("Wrong unrelated exception.");
  });
});
