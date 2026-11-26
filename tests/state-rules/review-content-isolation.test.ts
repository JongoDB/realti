import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { importStatePack, readImportedRuleState } from "../../lib/state-rules/packs";
import { actorId, publicPack, resetStorage } from "../state-rules/storage-fixtures";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
const quote = "Ask your agent to review the public notice.";
function evidencePack() {
  const pack = publicPack();
  const text = quote + "\n\nSecond public paragraph.";
  const snapshot = pack.sources[0].snapshots[0];
  snapshot.text = text; snapshot.hash = hashText(text);
  pack.rules[0].citations = [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, quote, locator: { section: "paragraphs 1-1", page: null } }];
  pack.rules[0].appliesWhen = { eq: ["home.state", "TX"] };
  return pack;
}
describe("docs/specs/state-rules.md: distinct candidate findings", () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(evidencePack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");
  });
  afterEach(async () => { await db?.close(); });
  it("exports passing redraft B without allowing the distinct mismatch on A to become authority", async () => {
    const { checkRule, draftRule } = await import("../../lib/state-rules/ai");
    const { exportRuleCandidate } = await import("../../lib/state-rules/review");
    const base = evidencePack().rules[0];
    const a: Rule = { ...base, ruleId: "TX.new.rule", reason: "First proposal." };
    const brief = { ruleId: a.ruleId, version: 1, state: a.scope.state, topic: a.topic, phase: a.phase, askRole: a.askRole, effectKind: a.effect.kind, facts: [] };
    const sel = (last: number) => [{ sourceId: base.citations[0].sourceId, snapshotHash: base.citations[0].snapshotHash, firstParagraph: 1, lastParagraph: last }];
    const aiA = new MemoryRuleAI({ candidate: a, result: "mismatch", findings: [{ field: "reason", finding: "Not supported", spans: [] }], path: "anthropic_zdr" });
    const draftedA = await draftRule(db, actor, { requestId: crypto.randomUUID(), brief, selections: sel(1), budgetBucket: "monthly" }, env, aiA);
    if (!draftedA.ok || !draftedA.itemId) throw new Error("A " + JSON.stringify(draftedA));
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: draftedA.itemId, expectedRevision: 1, budgetBucket: "monthly" }, env, aiA)).toMatchObject({ ok: true, result: "mismatch" });
    const b: Rule = { ...a, reason: "Better supported proposal.", citations: [{ ...a.citations[0], locator: { section: "paragraphs 1-2", page: null } }] };
    const aiB = new MemoryRuleAI({ candidate: b, result: "pass", findings: [], path: "anthropic_zdr" });
    const draftedB = await draftRule(db, actor, { requestId: crypto.randomUUID(), brief, selections: sel(2), budgetBucket: "monthly" }, env, aiB);
    if (!draftedB.ok || !draftedB.itemId) throw new Error("B " + JSON.stringify(draftedB));
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: draftedB.itemId, expectedRevision: 1, budgetBucket: "monthly" }, env, aiB)).toMatchObject({ ok: true, result: "pass" });
    const exported = await exportRuleCandidate(db, actor, { itemId: draftedB.itemId, expectedRevision: 1, release: 1 }, env);
    expect(exported).toMatchObject({ ok: true });
    const finding = (await db.query<{ id: string; state: string }>("SELECT id,state FROM rule_review_items WHERE cause='checker'")).rows[0];
    expect(finding.state).toBe("pending");
    expect(await exportRuleCandidate(db, actor, { itemId: draftedA.itemId, expectedRevision: 1, release: 1 }, env)).toMatchObject({ ok: false, code: "check_not_passed" });
  });
  it("a historical finding for other content cannot demote a Confirmed loaded rule", async () => {
    const { checkRule } = await import("../../lib/state-rules/ai");
    const { confirmRule } = await import("../../lib/state-rules/review");
    const loaded = evidencePack().rules[0];
    const ai = new MemoryRuleAI({ candidate: loaded, result: "pass", findings: [], path: "anthropic_zdr" });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: loaded.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: true });
    expect(await confirmRule(db, actor, { ruleId: loaded.ruleId, version: 1, expectedRevision: 1, basis: "Reviewed exact loaded evidence." }, env)).toMatchObject({ ok: true });
    const before = await readImportedRuleState(db);
    expect(before.packs[0].rules[0].status).toBe("Confirmed");
    const other = { ...loaded, reason: "A different unsupported draft." };
    // Historical same-version work may predate the new draft admission guard.
    await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,content_hash,findings) VALUES($1,1,'checker','historical-other',$2,$3,$4)", [loaded.ruleId, JSON.stringify(other), ruleContentHash(other), JSON.stringify([{field:"reason",finding:"Mismatch on other content",spans:[]}])]);
    const after = await readImportedRuleState(db);
    expect(after.packs[0].rules[0].status).toBe("Confirmed");
    expect(after.checks).toEqual(before.checks);
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "Confirmed" }]);
  });

});
