import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { AIError } from "../../lib/state-rules/ai-types";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { hashText, type Rule, type StatePack } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-never-live", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
const api = () => import("../../lib/state-rules/ai");
const quote = "Ask your agent to review the public notice.";
function evidencePack() {
  const pack = publicPack();
  const text = quote + "\n\nPUBLIC_SNAPSHOT_CONTEXT_CANARY " + "x".repeat(50);
  const snapshot = pack.sources[0].snapshots[0];
  snapshot.text = text; snapshot.hash = hashText(text);
  pack.rules[0].citations = [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, quote, locator: { section: "paragraphs 1-1", page: null } }];
  pack.rules[0].appliesWhen = { eq: ["home.state", "TX"] };
  return pack;
}
function candidate(id = "PA.notice.1", state = "PA"): Rule {
  return { ...evidencePack().rules[0], ruleId: id, scope: { state }, appliesWhen: { eq: ["home.state", state] }, statement: quote, reason: "Review the public explanation.", authorityKind: "explanation" };
}
function draftInput(rule: Rule, lastParagraph = 1) {
  return { requestId: crypto.randomUUID(), brief: { ruleId: rule.ruleId, version: rule.version, state: rule.scope.state, topic: rule.topic, phase: rule.phase, askRole: rule.askRole, effectKind: rule.effect.kind, facts: [] }, selections: [{ sourceId: rule.citations[0].sourceId, snapshotHash: rule.citations[0].snapshotHash, firstParagraph: 1, lastParagraph }], budgetBucket: "initial" as const };
}
const fake = (rule = candidate()) => new MemoryRuleAI({ candidate: rule, result: "pass", findings: [], path: "anthropic_zdr" });
const loadedInput = () => ({ requestId: crypto.randomUUID(), ruleId: evidencePack().rules[0].ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" as const });

describe("docs/specs/state-rules.md: operational AI recovery and initial drafting lifecycle", () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(evidencePack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");
  });
  afterEach(async () => { await db?.close(); });

  it("resolves an operational timeout after a paid retry drafts, checks and exports without rewriting its billing", async () => {
    const { draftRule, retryRuleAI, settleRuleAICost, checkRule } = await api();
    const { exportRuleCandidate } = await import("../../lib/state-rules/review");
    const failed = fake(); failed.draft = async () => { throw new AIError("timeout"); };
    expect(await draftRule(db, actor, draftInput(candidate()), env, failed)).toMatchObject({ ok: false, code: "timeout" });
    const job = (await db.query<{ id: string }>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_draft'")).rows[0];
    const failure = (await db.query<{ context: { kind: string; workHash: string }; candidate: null; state: string }>("SELECT context,candidate,state FROM rule_review_items WHERE cause='timeout'")).rows[0];
    expect(failure).toMatchObject({ candidate: null, state: "pending", context: { kind: "operational", stage: "draft", ids: { ruleId: candidate().ruleId, version: 1, jobId: job.id } } });
    expect(failure.context.workHash).toMatch(/^[a-f0-9]{64}$/);
    await settleRuleAICost(db, actor, { jobId: job.id, actualCostMicros: 17 }, env);
    const billing = (await db.query("SELECT * FROM rule_usage WHERE job_id=$1", [job.id])).rows;
    const ai = fake();
    const drafted = await retryRuleAI(db, actor, { jobId: job.id }, env, ai);
    expect(drafted).toMatchObject({ ok: true, result: "drafted" });
    if (!drafted.ok || !drafted.itemId) throw new Error("draft missing");
    expect((await db.query("SELECT state,disposition_reason,resolved_by,revision FROM rule_review_items WHERE cause='timeout'")).rows).toEqual([{ state: "resolved", disposition_reason: expect.stringMatching(/later.*draft/i), resolved_by: actorId, revision: 2 }]);
    expect((await db.query("SELECT * FROM rule_usage WHERE job_id=$1", [job.id])).rows).toEqual(billing);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "initial" }, env, ai)).toMatchObject({ ok: true, result: "pass" });
    expect(await exportRuleCandidate(db, actor, { itemId: drafted.itemId, expectedRevision: 1, release: 1 }, env)).toMatchObject({ ok: true });
  });

  it("uses input_bound for an operational size failure, with no candidate, provider call or reservation", async () => {
    const { draftRule } = await api(); const ai = fake();
    const input = draftInput(candidate()); input.brief.effectKind = "tax";
    expect(await draftRule(db, actor, input, env, ai)).toMatchObject({ ok: false, code: "input_too_large" });
    expect((await db.query("SELECT cause,candidate,context,findings FROM rule_review_items")).rows).toEqual([{ cause: "input_bound", candidate: null, context: { kind: "operational", workHash: expect.stringMatching(/^[a-f0-9]{64}$/), stage: "draft", ids: { ruleId: candidate().ruleId, version: 1 } }, findings: [{ field: "ai", finding: "input_bound", spans: [] }] }]);
    expect(ai.calls).toEqual([]); expect((await db.query("SELECT * FROM rule_usage")).rows).toEqual([]);
  });

  it("counts a settled row with unknown actual cost as its whole reservation", async () => {
    const { checkRule } = await api();
    const job = (await db.query<{ id: string }>("INSERT INTO rule_jobs(job_type,idempotency_key,state,attempts) VALUES ('rule_ai_check','legacy-settlement','failed',1) RETURNING id")).rows[0].id;
    await db.query("INSERT INTO rule_usage(job_id,provider,budget_bucket,period,reserved_cost_micros,actual_cost_micros,settled_at) VALUES ($1,'rule_ai','monthly',$2,195000,NULL,now())", [job, new Date().toISOString().slice(0, 7)]);
    const ai = fake();
    expect(await checkRule(db, actor, loadedInput(), { ...env, RULES_AI_MONTHLY_BUDGET_USD: "0.2" }, ai)).toMatchObject({ ok: false, code: "budget_exhausted" });
    expect(ai.calls).toEqual([]); expect((await db.query("SELECT * FROM rule_usage")).rows).toHaveLength(1);
  });

  it("a successful retry resolves only its operational receipt, never another logical work item or content finding", async () => {
    const { checkRule, retryRuleAI, settleRuleAICost } = await api();
    const failed = fake(); failed.check = async () => { throw new AIError("provider_unavailable"); };
    expect(await checkRule(db, actor, loadedInput(), env, failed)).toMatchObject({ ok: false, code: "provider_unavailable" });
    const job = (await db.query<{ id: string }>("SELECT id FROM rule_jobs")).rows[0].id;
    const original = (await db.query<{ context: object }>("SELECT context FROM rule_review_items WHERE cause='provider_unavailable'")).rows[0].context;
    await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,context) VALUES ($1,1,'timeout','other-work',$2),($1,1,'checker','content-conflict',$3)", [loadedInput().ruleId, JSON.stringify({ ...original, workHash: "f".repeat(64) }), JSON.stringify(original)]);
    await settleRuleAICost(db, actor, { jobId: job, actualCostMicros: 5 }, env);
    expect(await retryRuleAI(db, actor, { jobId: job }, env, fake())).toMatchObject({ ok: true, result: "pass" });
    expect((await db.query("SELECT cause,state FROM rule_review_items ORDER BY dedupe_key")).rows).toEqual([{ cause: "provider_unavailable", state: "resolved" }, { cause: "checker", state: "pending" }, { cause: "timeout", state: "pending" }]);
    expect((await db.query("SELECT actual_cost_micros FROM rule_usage WHERE job_id=$1", [job])).rows).toEqual([{ actual_cost_micros: 5 }]);
  });

  it("continues all 50 new PA rules on the initial allowance after the first one-rule pack is imported", async () => {
    const { draftRule, checkRule } = await api(); const { exportRuleCandidate } = await import("../../lib/state-rules/review");
    for (let index = 1; index <= 50; index++) {
      const rule = candidate(`PA.notice.${index}`), ai = fake(rule);
      const result = await draftRule(db, actor, draftInput(rule), env, ai);
      expect(result, `initial rule ${index}`).toMatchObject({ ok: true, result: "drafted" });
      if (!result.ok || !result.itemId) throw new Error("draft missing");
      expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: result.itemId, expectedRevision: 1, budgetBucket: "initial" }, env, ai)).toMatchObject({ ok: true, result: "pass" });
      if (index === 1) {
        const exported = await exportRuleCandidate(db, actor, { itemId: result.itemId, expectedRevision: 1, release: 1 }, env);
        expect(exported.ok).toBe(true); if (!exported.ok) throw new Error(exported.code);
        await importStatePack(exported.pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      }
    }
    expect((await db.query("SELECT budget_bucket,period,count(*)::integer AS n FROM rule_usage GROUP BY budget_bucket,period")).rows).toEqual([{ budget_bucket: "initial", period: "lifetime", n: 100 }]);
  });

  it("closes initial drafting offline with one immutable-purpose owner marker and keeps monthly work available", async () => {
    const service = await api(); const ai = fake();
    const drafted = await service.draftRule(db, actor, draftInput(candidate()), env, ai);
    if (!drafted.ok || !drafted.itemId) throw new Error("draft missing");
    expect(await service.closeInitialDrafting(db, actor, { state: "PA", reason: "Completed initial state research." }, { RULES_ADMIN_EMAIL: actor.email })).toEqual({ ok: true });
    const rows = (await db.query("SELECT * FROM rule_review_items WHERE cause='initial_drafting_closed'")).rows;
    expect(rows).toMatchObject([{ rule_id: "$initial:PA", version: 1, state: "resolved", dedupe_key: "initial-closed:PA", context: { state: "PA" }, resolved_by: actorId, resolved_attribution: "recorded", disposition_reason: "Completed initial state research." }]);
    expect(await service.closeInitialDrafting(db, actor, { state: "PA", reason: "A repeated submission cannot reopen or rewrite it." }, env)).toEqual({ ok: true });
    expect((await db.query("SELECT * FROM rule_review_items WHERE cause='initial_drafting_closed'")).rows).toEqual(rows);
    expect(await service.draftRule(db, actor, draftInput(candidate("PA.notice.2")), env, fake(candidate("PA.notice.2")))).toMatchObject({ ok: false, code: "allowance_scope" });
    expect(await service.checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "initial" }, env, ai)).toMatchObject({ ok: false, code: "allowance_scope" });
    expect(await service.checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: true, result: "pass" });
    expect(await service.draftRule(db, actor, draftInput(candidate("MD.notice.1", "MD")), env, fake(candidate("MD.notice.1", "MD")))).toMatchObject({ ok: true });
  });

  it("requires owner, supported state and explicit nonblank reason before closing", async () => {
    const { closeInitialDrafting } = await api();
    expect(await closeInitialDrafting(db, { ...actor, email: "stranger@example.invalid" }, { state: "PA", reason: "Done" }, env)).toEqual({ ok: false, code: "not_found" });
    for (const input of [{ state: "TX", reason: "Done" }, { state: "PA", reason: " " }, { state: "PA", reason: "Done", reopen: true }]) expect(await closeInitialDrafting(db, actor, input, env)).toEqual({ ok: false, code: "validation" });
    expect((await db.query("SELECT * FROM rule_review_items")).rows).toEqual([]);
  });

  it("existing stable IDs cannot draft or re-check against the initial allowance after import", async () => {
    const { draftRule, checkRule } = await api();
    const pack = evidencePack(); pack.state = "PA"; pack.rules = [candidate()];
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    const ai = fake();
    expect(await draftRule(db, actor, draftInput({ ...candidate(), version: 2 }), env, ai)).toMatchObject({ ok: false, code: "allowance_scope" });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: candidate().ruleId, version: 1, expectedRevision: 1, budgetBucket: "initial" }, env, ai)).toMatchObject({ ok: false, code: "allowance_scope" });
    expect(ai.calls).toEqual([]); expect((await db.query("SELECT * FROM rule_usage")).rows).toEqual([]);
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: candidate().ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: true, result: "pass" });
  });

  it("does not copy an imported pack or unquoted snapshot text into a failed check's context", async () => {
    const { checkRule } = await api();
    const ai = new MemoryRuleAI({ candidate: evidencePack().rules[0], result: "mismatch", findings: [{ field: "statement", finding: "Needs more support", spans: [] }], path: "anthropic_zdr" });
    expect(await checkRule(db, actor, loadedInput(), env, ai)).toMatchObject({ ok: true, result: "mismatch" });
    const row = (await db.query<{ context: object }>("SELECT context FROM rule_review_items WHERE cause='checker'")).rows[0];
    expect(row.context).toEqual({ loadedRuleId: loadedInput().ruleId, loadedVersion: 1 });
    for (const material of ["facts", "calendars", "countyTimeZones", "sources", "snapshots"]) expect(row.context).not.toHaveProperty(material);
    expect(JSON.stringify(row.context)).not.toContain("PUBLIC_SNAPSHOT_CONTEXT_CANARY");
    expect(JSON.stringify(row.context)).not.toContain("snapshots");
  });

  it("an unpublished finding stores only its root candidate ID and rule identity", async () => {
    const { draftRule, checkRule } = await api();
    const rule = candidate(), ai = fake(rule);
    const drafted = await draftRule(db, actor, draftInput(rule), env, ai);
    if (!drafted.ok || !drafted.itemId) throw new Error("draft missing");
    const mismatch = new MemoryRuleAI({ candidate: rule, result: "mismatch", findings: [{ field: "statement", finding: "Review the proposed wording", spans: [] }], path: "anthropic_zdr" });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "initial" }, env, mismatch)).toMatchObject({ ok: true, result: "mismatch" });
    expect((await db.query("SELECT context FROM rule_review_items WHERE cause='checker'")).rows).toEqual([{ context: { candidateItemId: drafted.itemId, ids: { ruleId: rule.ruleId, version: rule.version } } }]);
    expect((await db.query("SELECT context FROM rule_review_items WHERE id=$1", [drafted.itemId])).rows).toEqual([{ context: { schemaVersion: 1, state: "PA", facts: [], calendars: [], countyTimeZones: [] } }]);
  });
});

describe("docs/specs/state-rules.md: ID-only checker finding targets",()=>{
 let db:PGlite;
 beforeEach(async()=>{db=await resetStorage();const pack=evidencePack();pack.rules[0].effect={kind:"period",anchor:"events.contractEffective",anchorChoice:null,offset:{days:2,direction:"after"},count:"business",includeAnchor:false,calendarId:"test.calendar",calendarVersion:1,roll:"none",cutoff:null,zone:"property"};pack.calendars=[{calendarId:"test.calendar",version:1,weekendDays:[0,6],holidays:[],coverageStart:"2026-01-01",coverageEnd:"2027-12-31",citations:pack.rules[0].citations}];await importStatePack(pack,{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");});
 afterEach(async()=>{await db?.close();});
 it("rechecks an imported period finding using its exact stored pack context",async()=>{
  const {checkRule}=await api();const rule=(await db.query<{envelope:Rule}>("SELECT envelope FROM state_rule_versions")).rows[0].envelope;
  const id=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,1,'checker','loaded-recheck',$2,$3,$4) RETURNING id",[rule.ruleId,JSON.stringify(rule),JSON.stringify({loadedRuleId:rule.ruleId,loadedVersion:1}),(await import("../../lib/state-rules/model")).ruleContentHash(rule)])).rows[0].id;
  const ai=fake(rule);expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),itemId:id,expectedRevision:1,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:true,result:"pass"});expect(ai.calls).toHaveLength(1);
 });
 it("a new needs-re-check event permits a fresh check even when candidate and loaded revisions coincide",async()=>{
  const {checkRule}=await api();const {setRuleStatus}=await import("../../lib/state-rules/review");const {ruleContentHash}=await import("../../lib/state-rules/model");
  const pack=(await db.query<{pack:StatePack}>("SELECT pack FROM state_pack_releases")).rows[0].pack,rule=pack.rules[0];
  const context={schemaVersion:1,state:pack.state,facts:pack.facts,calendars:pack.calendars,countyTimeZones:pack.countyTimeZones};
  const id=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash,revision) VALUES($1,1,'candidate','revision-collision',$2,$3,$4,2) RETURNING id",[rule.ruleId,JSON.stringify(rule),JSON.stringify(context),ruleContentHash(rule)])).rows[0].id;
  const ai=fake(rule);expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),itemId:id,expectedRevision:2,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:true});
  expect(await setRuleStatus(db,actor,{ruleId:rule.ruleId,version:1,expectedRevision:1,action:"needs-re-check",reason:"A new owner review is required."},env)).toMatchObject({ok:true,revision:2});
  expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),ruleId:rule.ruleId,version:1,expectedRevision:2,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:true});expect(ai.calls).toHaveLength(2);
 });
 it("checks the current linked proposal, and a material edit gets a new check rather than the old snapshot",async()=>{
  const {checkRule}=await api();const {ruleContentHash}=await import("../../lib/state-rules/model");const pack=evidencePack(),original={...pack.rules[0],ruleId:"PA.linked",scope:{state:"PA"},appliesWhen:{eq:["home.state","PA"]} as Rule["appliesWhen"]};const context={schemaVersion:1,state:"PA",facts:[],calendars:[],countyTimeZones:[]};
  const root=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,1,'candidate','root',$2,$3,$4) RETURNING id",[original.ruleId,JSON.stringify(original),JSON.stringify(context),ruleContentHash(original)])).rows[0].id;
  const finding=(await db.query<{id:string}>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,1,'checker','finding',$2,$3,$4) RETURNING id",[original.ruleId,JSON.stringify(original),JSON.stringify({candidateItemId:root,ids:{ruleId:original.ruleId,version:1}}),ruleContentHash(original)])).rows[0].id;
  const input={requestId:crypto.randomUUID(),itemId:finding,expectedRevision:1,budgetBucket:"monthly" as const};const ai=fake(original);expect(await checkRule(db,actor,input,env,ai)).toMatchObject({ok:true});
  expect(await checkRule(db,actor,{requestId:crypto.randomUUID(),itemId:root,expectedRevision:1,budgetBucket:"monthly"},env,ai)).toMatchObject({ok:false,code:"already_attempted"});
  const revised={...original,statement:"A revised public proposal."};await db.query("UPDATE rule_review_items SET candidate=$2,content_hash=$3,revision=2 WHERE id=$1",[root,JSON.stringify(revised),ruleContentHash(revised)]);
  expect(await checkRule(db,actor,{...input,requestId:crypto.randomUUID()},env,ai)).toMatchObject({ok:true});
  expect(ai.calls.filter(c=>c.stage==="check").map(c=>c.stage==="check"?c.candidate.statement:"")).toEqual([original.statement,revised.statement]);
  const {exportRuleCandidate,resolveRuleReviewItem}=await import("../../lib/state-rules/review");
  expect(await exportRuleCandidate(db,actor,{itemId:root,expectedRevision:2,release:2},env)).toMatchObject({ok:false,code:"unresolved_finding"});
  expect(await resolveRuleReviewItem(db,actor,{itemId:finding,expectedRevision:1,disposition:"resolved",reason:"Reviewed the revised proposal and its new independent pass."},env)).toMatchObject({ok:true});
  expect(await exportRuleCandidate(db,actor,{itemId:root,expectedRevision:2,release:2},env)).toMatchObject({ok:true});
 });
});
