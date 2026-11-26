import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: " OWNER@EXAMPLE.INVALID " };
const now = new Date("2026-11-25T12:00:00Z");
const api = () => import("../../lib/state-rules/review-queue");

describe("docs/specs/state-rules.md: owner candidate queue and export", () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2", [now, new Date("2026-12-25T12:00:00Z")]);
    for (const source of publicPack().sources) await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$3,'success','allowed')", [source.sourceId, source.snapshots[0].hash, now]);
  });
  afterEach(async () => { await db?.close(); });
  async function item(version = 2, cause = "candidate") {
    const pack = publicPack(); const rule = { ...pack.rules[0], version };
    const context = { schemaVersion: 1 as const, state: pack.state, facts: pack.facts, calendars: pack.calendars, countyTimeZones: pack.countyTimeZones };
    const id = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [rule.ruleId, version, cause, crypto.randomUUID(), JSON.stringify(rule), JSON.stringify(context), ruleContentHash(rule)])).rows[0].id;
    return { id, rule, context };
  }
  async function pass(value: Awaited<ReturnType<typeof item>>) {
    const evidence = await evidenceForRule(db, value.rule, value.context, now);
    expect(evidence.ok).toBe(true); if (!evidence.ok) throw new Error(evidence.code);
    await db.query("INSERT INTO rule_checks(review_item_id,rule_id,version,stage,content_hash,evidence_hash,result) VALUES ($1,$2,$3,'check',$4,$5,'pass')", [value.id, value.rule.ruleId, value.rule.version, ruleContentHash(value.rule), evidence.evidenceHash]);
  }

  it("rejects nonowners before reading any private queue or mutating candidates", async () => {
    const { editRuleCandidate, resolveRuleReviewItem, exportRuleCandidate, ruleReviewOverview } = await api();
    const query = vi.fn(); const forbidden = { query };
    const stranger = { ...actor, email: "someone@example.invalid" };
    expect(await editRuleCandidate(forbidden, stranger, {}, env)).toEqual({ ok: false, code: "not_found" });
    expect(await resolveRuleReviewItem(forbidden, stranger, {}, env)).toEqual({ ok: false, code: "not_found" });
    expect(await exportRuleCandidate(forbidden, stranger, {}, env)).toEqual({ ok: false, code: "not_found" });
    await expect(ruleReviewOverview(forbidden, stranger, env)).rejects.toThrow("not_found");
    expect(query).not.toHaveBeenCalled();
  });

  it("erases correction submitter detail while retained public review/check rows export no private identity", async()=>{
    const {exportRuleCandidate}=await api();const value=await item();await pass(value);
    await db.query("INSERT INTO rule_corrections(rule_id,version,submitter_id,submitter_attribution,submitter_role,category,field,suggested_value,locator) VALUES ('TX.forms.review',1,$1,'recorded','agent','wording','private-field@example.invalid','{\"email\":\"private-submit@example.invalid\"}','{\"text\":\"private-locator\"}')",[actorId]);
    await db.query("UPDATE rule_review_items SET resolved_by=$1,resolved_attribution='recorded' WHERE id=$2",[actorId,value.id]);
    const {eraseAccountCorrectionsStandalone}=await import("../../lib/data-rights/account-corrections");
    await eraseAccountCorrectionsStandalone(actorId,{db});
    const beforeAuthDeletion=await exportRuleCandidate(db,actor,{itemId:value.id,expectedRevision:1,release:2},env,now);
    expect(beforeAuthDeletion.ok).toBe(true);expect(JSON.stringify(beforeAuthDeletion)).not.toContain("private-");expect(JSON.stringify(beforeAuthDeletion)).not.toContain("submitter");
    await db.query('DELETE FROM "user" WHERE id=$1',[actorId]);
    expect((await db.query("SELECT submitter_id,submitter_attribution,field,suggested_value,locator FROM rule_corrections")).rows).toEqual([{submitter_id:null,submitter_attribution:"erased",field:null,suggested_value:null,locator:null}]);
    expect((await db.query("SELECT resolved_by,resolved_attribution FROM rule_review_items WHERE id=$1",[value.id])).rows).toEqual([{resolved_by:null,resolved_attribution:"erased"}]);
    expect((await db.query("SELECT result FROM rule_checks")).rows).toEqual([{result:"pass"}]);
    const replacement={userId:"replacement-owner",email:"replacement@example.invalid"};
    const exported=await exportRuleCandidate(db,replacement,{itemId:value.id,expectedRevision:1,release:2},{RULES_ADMIN_EMAIL:replacement.email},now);
    expect(exported.ok).toBe(true);expect(JSON.stringify(exported)).not.toContain("private-");expect(JSON.stringify(exported)).not.toContain(actorId);expect(JSON.stringify(exported)).not.toContain("submitter");
  });

  it("edits unpublished content in place, retains context and old check audit, and requires another pass", async () => {
    const { editRuleCandidate, exportRuleCandidate } = await api();
    const value = await item(); await pass(value);
    const result = await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: { ...value.rule, statement: "Ask your agent to review the applicable public forms." } }, env, now);
    expect(result).toMatchObject({ ok: true, revision: 2 });
    const row = (await db.query<{ candidate: { statement: string }; context: unknown; content_hash: string; evidence_hash: string | null }>("SELECT candidate,context,content_hash,evidence_hash FROM rule_review_items WHERE id=$1", [value.id])).rows[0];
    expect(row.context).toEqual(value.context); expect(row.candidate.statement).toContain("applicable public forms");
    expect(row.content_hash).not.toBe(ruleContentHash(value.rule)); expect(row.evidence_hash).toBeNull();
    expect((await db.query("SELECT id FROM rule_checks")).rows).toHaveLength(1);
    expect(await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 2, release: 2 }, env, now)).toMatchObject({ ok: false, code: "check_not_passed" });
  });

  it("editing a candidate of loaded content creates a new candidate version without changing immutable rows", async () => {
    const { editRuleCandidate } = await api(); const value = await item(1);
    const before = (await db.query("SELECT envelope,content_hash FROM state_rule_versions")).rows;
    expect(await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: { ...value.rule, statement: "Ask your agent to verify which forms apply." } }, env, now)).toMatchObject({ ok: true, revision: 2 });
    expect((await db.query("SELECT version,candidate->>'version' AS candidate_version FROM rule_review_items WHERE id=$1", [value.id])).rows).toEqual([{ version: 2, candidate_version: "2" }]);
    expect((await db.query("SELECT envelope,content_hash FROM state_rule_versions")).rows).toEqual(before);
  });

  it("editing a source finding creates a candidate while retaining the original unresolved warning", async () => {
    const { editRuleCandidate } = await api(); const value = await item(1, "source_changed");
    const result = await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: { ...value.rule, statement: "Ask your agent to verify the changed public forms." } }, env, now);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect(result.itemId).not.toBe(value.id);
    expect((await db.query("SELECT cause,state,version,revision FROM rule_review_items WHERE id=$1", [value.id])).rows).toEqual([{ cause: "source_changed", state: "pending", version: 1, revision: 1 }]);
    expect((await db.query("SELECT cause,version FROM rule_review_items WHERE id=$1", [result.itemId])).rows).toEqual([{ cause: "candidate", version: 2 }]);
  });

  it("rejects stale and malformed direct edits without changing revision or identity", async () => {
    const { editRuleCandidate, resolveRuleReviewItem } = await api(); const value = await item();
    expect(await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 9, candidate: value.rule }, env, now)).toMatchObject({ ok: false, code: "stale_rule" });
    expect(await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: { ...value.rule, ruleId: "foreign.rule" } }, env, now)).toMatchObject({ ok: false });
    expect(await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: value.rule, context: {} }, env, now)).toMatchObject({ ok: false, code: "validation" });
    expect(await resolveRuleReviewItem(db, actor, { itemId: value.id, expectedRevision: 9, disposition: "dismissed", reason: "No longer needed" }, env, now)).toMatchObject({ ok: false, code: "stale_rule" });
    expect((await db.query("SELECT revision FROM rule_review_items WHERE id=$1", [value.id])).rows).toEqual([{ revision: 1 }]);
  });

  it("never silently dismisses a checker mismatch and preserves state on refusal", async () => {
    const { resolveRuleReviewItem } = await api(); const value = await item(2, "checker_mismatch");
    await db.query("INSERT INTO rule_checks(review_item_id,rule_id,version,stage,content_hash,evidence_hash,result,findings) VALUES ($1,$2,2,'check',$3,$4,'mismatch','[]')", [value.id, value.rule.ruleId, ruleContentHash(value.rule), "a".repeat(64)]);
    expect(await resolveRuleReviewItem(db, actor, { itemId: value.id, expectedRevision: 1, disposition: "dismissed", reason: "Reviewed" }, env, now)).toMatchObject({ ok: false, code: "check_not_passed" });
    expect((await db.query("SELECT state,revision FROM rule_review_items WHERE id=$1", [value.id])).rows).toEqual([{ state: "pending", revision: 1 }]);
    await pass(value);
    expect(await resolveRuleReviewItem(db, actor, { itemId: value.id, expectedRevision: 1, disposition: "dismissed", reason: "Rechecked against current public evidence" }, env, now)).toMatchObject({ ok: true, revision: 2 });
  });

  it("disposes a structured correction through the same command without confirming the rule", async () => {
    const { resolveRuleReviewItem } = await api();
    const id = (await db.query<{ id: string }>("INSERT INTO rule_corrections(rule_id,version,submitter_id,submitter_role,category,field) VALUES ('TX.forms.review',1,$1,'agent','wording','statement') RETURNING id", [actorId])).rows[0].id;
    expect(await resolveRuleReviewItem(db, actor, { itemId: id, expectedRevision: 1, disposition: "resolved", reason: "Used permitted public evidence to prepare a new candidate" }, env, now)).toMatchObject({ ok: true, revision: 2 });
    expect((await db.query("SELECT state,resolved_by,resolved_attribution FROM rule_corrections WHERE id=$1", [id])).rows).toEqual([{ state: "resolved", resolved_by: actorId, resolved_attribution: "recorded" }]);
    expect((await db.query("SELECT next_status FROM rule_status_events WHERE next_status='Confirmed'")).rows).toEqual([]);
  });

  it("exports only a fresh passing public candidate as a valid pack with no account details or writes", async () => {
    const { exportRuleCandidate } = await api(); const value = await item(); await pass(value);
    const counts = (await db.query("SELECT count(*)::integer AS n FROM state_rule_versions")).rows;
    const result = await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, release: 2 }, env, now);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect(statePackSchema.safeParse(result.pack).success).toBe(true);
    expect(result.pack.rules).toHaveLength(1); expect(result.pack.rules[0]).toMatchObject({ status: "AI-drafted", reviewer: null });
    expect(JSON.stringify(result)).not.toContain(actorId); expect(JSON.stringify(result)).not.toContain(actor.email);
    expect((await db.query("SELECT count(*)::integer AS n FROM state_rule_versions")).rows).toEqual(counts);
    await db.exec("UPDATE rule_sources SET health='overdue'");
    expect(await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, release: 2 }, env, now)).toMatchObject({ ok: false, code: "evidence_stale" });
  });

  it("builds bounded owner summaries and reads audit, public paragraphs and affected counts only on selection", async () => {
    const { ruleReviewOverview, ruleReviewItem, ruleReviewRule, ruleReviewSource } = await api(); const value = await item(); await pass(value);
    const view = await ruleReviewOverview(db, actor, env, now);
    expect(view.queue).toEqual(expect.arrayContaining([expect.objectContaining({ id: value.id, kind: "candidate" })]));
    expect(await ruleReviewItem(db,actor,value.id,env,now)).toMatchObject({candidate:value.rule,context:value.context,affectedSteps:0});
    expect(await ruleReviewRule(db,actor,{ruleId:"TX.forms.review",version:1},env,now)).toMatchObject({ ruleId: "TX.forms.review", status: "AI-drafted", eligibleToConfirm: false });
    expect((await ruleReviewSource(db,actor,view.sources[0],env,now))?.paragraphs[0].index).toBe(1);
    expect(view.budgets).toMatchObject({ initial: { capMicros: 0, usedMicros: 0 }, monthly: { capMicros: 0, usedMicros: 0, period: "2026-11" } });
    expect(view.live.enabled).toBe(false); expect(view.jobs).toEqual([]);
    expect(JSON.stringify(view)).not.toContain(actorId); expect(JSON.stringify(view)).not.toContain(actor.email);
  });
  it("shows a persisted privacy pause and requires an explicit owner disposition to resume", async () => {
    const { ruleReviewOverview, resolveRuleReviewItem } = await api();
    const value = await item(2, "privacy_evidence");
    await db.query("UPDATE rule_review_items SET findings=$2 WHERE id=$1", [value.id, JSON.stringify([{ field: "privacy", finding: "Missing per-request evidence", spans: [] }])]);
    const ready = { ...env, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "local-unused-fixture", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
    expect((await ruleReviewOverview(db, actor, ready, now)).live).toMatchObject({ enabled: false, disabledReasons: expect.arrayContaining(["privacy_evidence"]) });
    expect(await resolveRuleReviewItem(db, actor, { itemId: value.id, expectedRevision: 1, disposition: "dismissed", reason: "Explicitly verified the configured no-retention path" }, ready, now)).toMatchObject({ ok: true });
    expect((await ruleReviewOverview(db, actor, ready, now)).live.enabled).toBe(true);
  });

  it("uses shared lifetime and current UTC-month AI costs, retaining uncertain reservations", async () => {
    const { ruleReviewOverview } = await api();
    for (const [index, bucket, period, reserved, actual, settled] of [
      [1, "initial", "lifetime", 100, 25, true],
      [2, "initial", "lifetime", 200, null, false],
      [3, "monthly", "2026-11", 300, 10, false],
      [4, "monthly", "2026-10", 999, 999, true],
      [5, "monthly", "2026-11", 50, null, true],
    ] as const) {
      const job = (await db.query<{ id: string }>("INSERT INTO rule_jobs(job_type,idempotency_key,state,attempts) VALUES ('rule_ai_check',$1,'uncertain',1) RETURNING id", [String(index)])).rows[0].id;
      await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_cost_micros,actual_cost_micros,settled_at) VALUES ($1,'rule_ai',$2,$3,$4,$5,$6)", [job, bucket, period, reserved, actual, settled ? now : null]);
    }
    const view = await ruleReviewOverview(db, actor, { ...env, RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" }, now);
    expect(view.budgets).toEqual({ initial: { capMicros: 150000000, usedMicros: 225, closedStates: [] }, monthly: { capMicros: 20000000, usedMicros: 350, period: "2026-11" } });
    expect(view.jobs).toHaveLength(5);
    expect(view.jobs.every(job => job.state === "uncertain")).toBe(true);
    expect(JSON.stringify(view)).not.toContain("idempotency_key");
  });

  it("refuses export replay from stale revisions and another unresolved checker finding", async () => {
    const { exportRuleCandidate, resolveRuleReviewItem } = await api();
    const value = await item(); await pass(value);
    expect(await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 9, release: 2 }, env, now)).toMatchObject({ ok: false, code: "stale_rule" });
    const blocking = await item(2, "checker_mismatch");
    expect(await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, release: 2 }, env, now)).toMatchObject({ ok: false, code: "unresolved_finding" });
    const other = await item(2, "checker_mismatch");
    expect(await resolveRuleReviewItem(db, actor, { itemId: blocking.id, expectedRevision: 1, disposition: "resolved", reason: "Reviewed this finding; the other requires its own disposition" }, env, now)).toMatchObject({ ok: true });
    expect(await exportRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, release: 2 }, env, now)).toMatchObject({ ok: false, code: "unresolved_finding" });
    expect((await db.query("SELECT state FROM rule_review_items WHERE id=$1", [other.id])).rows).toEqual([{ state: "pending" }]);
  });

  it("resolves an unpublished checker finding only after its linked current candidate passes, retaining original audit content", async () => {
    const { editRuleCandidate, resolveRuleReviewItem, ruleReviewOverview, ruleReviewItem } = await api();
    const value = await item();
    const originalHash = ruleContentHash(value.rule);
    const findingId = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash,findings) VALUES ($1,2,'checker','linked-unpublished',$2,$3,$4,$5) RETURNING id", [value.rule.ruleId, JSON.stringify(value.rule), JSON.stringify({ candidateItemId: value.id }), originalHash, JSON.stringify([{ field: "statement", finding: "Original claim exceeds the evidence", spans: [] }])])).rows[0].id;
    const reason = { itemId: findingId, expectedRevision: 1, disposition: "resolved", reason: "Revised the candidate and independently rechecked current public evidence" };
    expect(await resolveRuleReviewItem(db, actor, reason, env, now)).toMatchObject({ ok: false, code: "check_not_passed" });
    const revised = { ...value.rule, statement: "Ask your agent to verify which public forms apply." };
    expect(await editRuleCandidate(db, actor, { itemId: value.id, expectedRevision: 1, candidate: revised }, env, now)).toMatchObject({ ok: true });
    await pass({ ...value, rule: revised });
    expect(await ruleReviewItem(db,actor,findingId,env,now)).toMatchObject({ currentRule: value.rule, candidate: revised, contentHash: originalHash });
    expect(await resolveRuleReviewItem(db, actor, reason, env, now)).toMatchObject({ ok: true, revision: 2 });
    const view = await ruleReviewOverview(db, actor, env, now);
    expect(view.history?.find(row => row.id === findingId)).toMatchObject({state:"resolved"});
    expect(await ruleReviewItem(db,actor,findingId,env,now)).toBeNull();
    expect((await db.query("SELECT content_hash,candidate,findings FROM rule_review_items WHERE id=$1", [findingId])).rows).toEqual([{ content_hash: originalHash, candidate: value.rule, findings: [{ field: "statement", finding: "Original claim exceeds the evidence", spans: [] }] }]);
    expect((await db.query("SELECT id FROM rule_status_events WHERE next_status='Confirmed'")).rows).toEqual([]);
  });

  it("does not follow a checker pointer to another rule or version", async () => {
    const { resolveRuleReviewItem } = await api();
    const value = await item(2); const otherVersion = await item(3); await pass(otherVersion);
    const id = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES ($1,2,'checker','wrong-version-link',$2,$3,$4) RETURNING id", [value.rule.ruleId, JSON.stringify(value.rule), JSON.stringify({ candidateItemId: otherVersion.id }), ruleContentHash(value.rule)])).rows[0].id;
    expect(await resolveRuleReviewItem(db, actor, { itemId: id, expectedRevision: 1, disposition: "dismissed", reason: "A foreign version pass cannot resolve this finding" }, env, now)).toMatchObject({ ok: false });
    expect((await db.query("SELECT state,revision FROM rule_review_items WHERE id=$1", [id])).rows).toEqual([{ state: "pending", revision: 1 }]);
  });

  it("keeps a finding linked to the candidate explicitly prepared from its edit form", async () => {
    const { editRuleCandidate, resolveRuleReviewItem } = await api();
    const value = await item();
    const originalHash = ruleContentHash(value.rule);
    const id = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES ($1,2,'checker','edit-linked-finding',$2,$3,$4) RETURNING id", [value.rule.ruleId, JSON.stringify(value.rule), JSON.stringify({ candidateItemId: value.id }), originalHash])).rows[0].id;
    const revised = { ...value.rule, statement: "Ask your agent to verify the reviewed public form requirements." };
    const result = await editRuleCandidate(db, actor, { itemId: id, expectedRevision: 1, candidate: revised }, env, now);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect((await db.query("SELECT context->>'candidateItemId' AS linked_id,revision,candidate,content_hash,state FROM rule_review_items WHERE id=$1", [id])).rows).toEqual([{ linked_id: result.itemId, revision: 2, candidate: value.rule, content_hash: originalHash, state: "pending" }]);
    await pass({ ...value, id: result.itemId, rule: revised });
    expect(await resolveRuleReviewItem(db, actor, { itemId: id, expectedRevision: 2, disposition: "resolved", reason: "Prepared and rechecked the linked current candidate" }, env, now)).toMatchObject({ ok: true, revision: 3 });
  });

});
