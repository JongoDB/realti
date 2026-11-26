import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { checkRule, draftRule } from "../../lib/state-rules/ai";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { passingRuleCheck, confirmRule } from "../../lib/state-rules/review";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { computedFixture } from "./computed-commencement-fixtures";
import { actorId, resetStorage } from "./storage-fixtures";

const now = new Date("2026-11-26T15:00:00.000Z");
const actor = { userId: actorId, email: "owner@example.invalid" };
const env = {
  RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true",
  RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true",
  ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_MONTHLY_BUDGET_USD: "20",
};
type Fault = "approval absent" | "delay absent" | "authority absent" | "off by one" | "wrong source";

function scenario(fault?: Fault) {
  const fixture = computedFixture();
  // The Memory provider must cite the exact paragraphs selected for drafting.
  fixture.approval.locator.section = "paragraphs 1-2";
  fixture.delay.locator.section = "paragraphs 1-2";
  fixture.authority.locator.section = "paragraphs 1-1";
  const enactment = fixture.pack.sources[0].snapshots[0];
  const counting = fixture.pack.sources[1].snapshots[0];
  if (fault === "approval absent") enactment.text = enactment.text.replace(fixture.approval.quote, "Approval date not on file.");
  if (fault === "delay absent") enactment.text = enactment.text.replace(fixture.delay.quote, "Commencement clause not on file.");
  if (fault === "authority absent") counting.text = "Counting authority not on file.";
  if (fault === "off by one") {
    fixture.rule.effectiveFrom = "2024-12-02";
    // A literal date cannot rescue contradictory explicit computation metadata.
    enactment.text += "\n\nEffective December 2, 2024.";
  }
  enactment.hash = hashText(enactment.text);
  counting.hash = hashText(counting.text);
  fixture.approval.snapshotHash = fixture.delay.snapshotHash = enactment.hash;
  fixture.authority.snapshotHash = counting.hash;
  if (fault === "wrong source") {
    fixture.approval.sourceId = fixture.delay.sourceId = fixture.authority.sourceId;
    fixture.approval.snapshotHash = fixture.delay.snapshotHash = counting.hash;
  }
  return fixture;
}

function context(rule: Rule) {
  return { schemaVersion: 1 as const, state: rule.scope.state, facts: [], calendars: [], countyTimeZones: [] };
}
const memory = (rule: Rule) => new MemoryRuleAI({ candidate: rule, result: "pass", findings: [], path: "anthropic_zdr" });

// These are isolated synthetic SQL unit fixtures, not importable packs. Keep
// fixtureOnly/synthetic intact; no actual PA law, import, or source check is claimed.
async function seedSources(db: PGlite, fixture: ReturnType<typeof scenario>) {
  expect(fixture.pack.fixtureOnly).toBe(true);
  for (const source of fixture.pack.sources) {
    expect(source.synthetic).toBe(true);
    const url = new URL(source.url);
    await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,health,last_success_at,next_due_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,'healthy',$8,$9)`, [source.sourceId, source.url, source.publisher, source.rights, source.permissionNotes, url.hostname, url.pathname, now, new Date(now.getTime() + 30 * 86400000)]);
    for (const snapshot of source.snapshots) {
      await db.query(`INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,fetched_at,page_map)
        VALUES($1,$2,$3,$4,'[]')`, [source.sourceId, snapshot.hash, snapshot.text, now]);
      await db.query(`INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision)
        VALUES($1,$2,'success',$3,$3,'allowed')`, [source.sourceId, snapshot.hash, now]);
    }
  }
}
async function seedCandidate(db: PGlite, rule: Rule) {
  return (await db.query<{ id: string }>(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash)
    VALUES($1,$2,'candidate',$3,$4,$5,$6) RETURNING id`, [rule.ruleId, rule.version, crypto.randomUUID(), JSON.stringify(rule), JSON.stringify(context(rule)), ruleContentHash(rule)])).rows[0].id;
}
function draftInput(fixture: ReturnType<typeof scenario>, rule: Rule = fixture.rule) {
  return {
    requestId: crypto.randomUUID(), budgetBucket: "monthly" as const,
    brief: { ruleId: rule.ruleId, version: rule.version, state: rule.scope.state, topic: rule.topic, phase: rule.phase, askRole: rule.askRole, effectKind: rule.effect.kind, facts: [] },
    selections: fixture.pack.sources.map(source => ({ sourceId: source.sourceId, snapshotHash: source.snapshots[0].hash, firstParagraph: 1, lastParagraph: source.sourceId === "synthetic-enactment" ? 2 : 1 })),
  };
}

async function expectUnpublished(db: PGlite) {
  expect((await db.query("SELECT id FROM state_pack_releases")).rows).toEqual([]);
  expect((await db.query("SELECT id FROM state_rule_versions")).rows).toEqual([]);
  expect((await db.query("SELECT id FROM rule_status_events WHERE next_status='Confirmed'")).rows).toEqual([]);
  expect((await db.query("SELECT id FROM state_readiness")).rows).toEqual([]);
}

describe("docs/specs/state-rules.md: computed commencement in real review and draft services", () => {
  let db: PGlite;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    db = await resetStorage();
  });
  afterEach(async () => { await db?.close(); vi.useRealTimers(); });

  it("accepts computed evidence after an independent check without importing or confirming the synthetic candidate", async () => {
    const fixture = scenario();
    await seedSources(db, fixture);
    const id = await seedCandidate(db, fixture.rule), ai = memory(fixture.rule);
    expect(await passingRuleCheck(db, fixture.rule, context(fixture.rule), now)).toMatchObject({ ok: false, code: "check_not_passed" });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: id, expectedRevision: 1, budgetBucket: "monthly" }, env, ai, now)).toMatchObject({ ok: true, result: "pass" });
    expect(ai.calls.map(call => call.stage)).toEqual(["check"]);
    expect(await passingRuleCheck(db, fixture.rule, context(fixture.rule), now)).toMatchObject({ ok: true });
    // An unpublished synthetic candidate cannot become loaded guidance.
    expect(await confirmRule(db, actor, { ruleId: fixture.rule.ruleId, version: 1, expectedRevision: 1, basis: "Synthetic unit fixture only." }, env, now)).toMatchObject({ ok: false, code: "not_found" });
    await expectUnpublished(db);
  });

  it.each(["approval absent", "delay absent", "authority absent", "wrong source"] as const)("refuses a review candidate with %s before a checker call or publication", async fault => {
    const fixture = scenario(fault);
    await seedSources(db, fixture);
    const id = await seedCandidate(db, fixture.rule), ai = memory(fixture.rule);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: id, expectedRevision: 1, budgetBucket: "monthly" }, env, ai, now)).toMatchObject({ ok: false, code: "quote_invalid" });
    expect(ai.calls).toEqual([]);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toEqual([]);
    expect(await passingRuleCheck(db, fixture.rule, context(fixture.rule), now)).toMatchObject({ ok: false });
    await expectUnpublished(db);
  });

  it("refuses an off-by-one computation despite a real independent pass and a matching literal date", async () => {
    const fixture = scenario("off by one");
    await seedSources(db, fixture);
    const id = await seedCandidate(db, fixture.rule), ai = memory(fixture.rule);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: id, expectedRevision: 1, budgetBucket: "monthly" }, env, ai, now)).toMatchObject({ ok: true, result: "pass" });
    expect(await passingRuleCheck(db, fixture.rule, context(fixture.rule), now)).toMatchObject({ ok: false, code: "dates_missing" });
    await expectUnpublished(db);
  });

  it("admits a correctly computed Memory draft without creating a check pass, import, confirmation or readiness", async () => {
    const fixture = scenario();
    await seedSources(db, fixture);
    const ai = memory(fixture.rule);
    const result = await draftRule(db, actor, draftInput(fixture), env, ai, now);
    expect(result).toMatchObject({ ok: true, result: "drafted" });
    expect(ai.calls.map(call => call.stage)).toEqual(["draft"]);
    expect((await db.query<{ candidate: Rule }>("SELECT candidate FROM rule_review_items WHERE cause='candidate'")).rows).toEqual([{ candidate: fixture.rule }]);
    expect((await db.query("SELECT id FROM rule_checks WHERE stage='check'")).rows).toEqual([]);
    await expectUnpublished(db);
  });

  it.each(["approval absent", "delay absent", "authority absent", "off by one", "wrong source"] as const)("rejects a Memory draft with %s before storing a candidate", async fault => {
    const fixture = scenario(fault);
    await seedSources(db, fixture);
    const ai = memory(fixture.rule);
    expect(await draftRule(db, actor, draftInput(fixture), env, ai, now)).toMatchObject({ ok: false, code: "invalid_output" });
    expect(ai.calls.map(call => call.stage)).toEqual(["draft"]);
    expect((await db.query("SELECT id FROM rule_review_items WHERE candidate IS NOT NULL")).rows).toEqual([]);
    expect((await db.query("SELECT id FROM rule_checks WHERE result IN ('pass','drafted')")).rows).toEqual([]);
    await expectUnpublished(db);
  });

  it("keeps the literal-date path working without materializing computed metadata", async () => {
    const fixture = scenario();
    const { computedCommencement: omitted, ...literal } = fixture.rule;
    expect(omitted).toBeDefined();
    literal.effectiveFrom = "2024-10-02";
    // Preserve an exact literal date in the selected permitted fixture text.
    const snapshot = fixture.pack.sources[0].snapshots[0];
    snapshot.text = "2024-10-02\n\n" + fixture.delay.quote;
    snapshot.hash = hashText(snapshot.text);
    literal.citations = [{ ...fixture.approval, quote: "2024-10-02", snapshotHash: snapshot.hash }, { ...fixture.delay, snapshotHash: snapshot.hash }, fixture.authority];
    await seedSources(db, fixture);
    const ai = memory(literal);
    expect(await draftRule(db, actor, draftInput(fixture, literal), env, ai, now)).toMatchObject({ ok: true, result: "drafted" });
    const candidate = (await db.query<{ id: string; candidate: Rule }>("SELECT id,candidate FROM rule_review_items WHERE cause='candidate'")).rows[0];
    expect(candidate.candidate).not.toHaveProperty("computedCommencement");
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: candidate.id, expectedRevision: 1, budgetBucket: "monthly" }, env, ai, now)).toMatchObject({ ok: true, result: "pass" });
    expect(await passingRuleCheck(db, literal, context(literal), now)).toMatchObject({ ok: true });
    await expectUnpublished(db);
  });
});
