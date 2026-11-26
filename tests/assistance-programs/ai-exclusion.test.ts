import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PGlite } from "@electric-sql/pglite";
import * as catalogApi from "../../lib/assistance-programs/catalog";
import { checkRule, draftRule, retryRuleAI, runQueuedSourceRechecks } from "../../lib/state-rules/ai";
import { AIError } from "../../lib/state-rules/ai-types";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import { ruleReviewOverview, ruleReviewSource } from "../../lib/state-rules/review-queue";
import { registerSource, sourceById } from "../../lib/state-rules/sources";
import { RuleReviewPanel } from "../../app/admin/state-rules/review-panel";
import { elements } from "../helpers/html";
import { actorId, publicPack, resetStorage } from "../state-rules/storage-fixtures";
import { changeSource, retainedQuote } from "../state-rules/source-change-fixtures";

vi.mock("../../app/admin/state-rules/review-actions", () => ({ ruleReviewAction: vi.fn() }));

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "fixture-never-live", RULES_AI_MONTHLY_BUDGET_USD: "20" };
const catalogs = catalogApi.loadAssistanceCatalogs();
const reference = catalogApi.catalogSources(catalogs.find(catalog => catalog.state === "PA")!)[0];
const text = `${retainedQuote}\n\nSYNTHETIC_REFERENCE_HUMAN_CANARY public context.`;

describe("docs/specs/cash-to-close.md: assistance source identities never enter RULES AI", () => {
  let db: PGlite;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-02-01T12:00:00Z"));
    db = await resetStorage();
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); await db?.close(); });

  async function fixture(identity: "catalog-id" | "canonical-url" | "ordinary", secondary = false) {
    const pack = publicPack(), source = pack.sources[0];
    source.sourceId = identity === "catalog-id" ? reference.rulesSourceId : "00-approved-alias";
    source.url = identity === "canonical-url" ? reference.url : "https://www.phfa.org/unrelated-synthetic-reference";
    source.publisher = "Synthetic local fixture agency";
    source.permissionNotes = "Synthetic fixture only; no assertion of PHFA full-text retention permission.";
    source.rights = "public_government";
    source.snapshots = [{ ...source.snapshots[0], text, hash: hashText(text), retrievedAt: new Date().toISOString(), pages: [] }];
    if (secondary) pack.sources.push({ ...structuredClone(source), sourceId: "secondary-catalog-alias", url: reference.url });
    const rule: Rule = { ...pack.rules[0], status: "AI-drafted", reviewer: null, lastVerifiedAt: null, appliesWhen: { eq: ["home.state", "TX"] },
      citations: pack.sources.map(item => ({ sourceId: item.sourceId, snapshotHash: hashText(text), quote: retainedQuote, locator: { section: "paragraphs 1-1", page: null } })),
    };
    pack.rules = [rule];
    // Seed the normal registry and immutable snapshot paths with synthetic
    // evidence. The final query differs from the canonical catalog URL.
    for (const item of pack.sources) {
      const url = new URL(item.url), final = new URL(item.url); final.searchParams.set("render", "fixture");
      await registerSource(db, { sourceId: item.sourceId, canonicalUrl: item.url, publisher: item.publisher, rights: item.rights,
        permissionNotes: item.permissionNotes, allowedHost: url.hostname, allowedPath: url.pathname, maxPdfPages: 1, intervalDays: 30 });
      await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES($1,$2,$3,$4,$5,'[]')", [item.sourceId, hashText(text), text, final.href, new Date()]);
    }
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/test", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$1::timestamptz+interval '30 days'", [new Date()]);
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',$1,$1,'allowed' FROM rule_source_snapshots", [new Date()]);
    return { pack, rule, sourceId: source.sourceId, source: await sourceById(db, source.sourceId) };
  }
  const aiFor = (candidate: Rule) => new MemoryRuleAI({ candidate, result: "pass", findings: [], path: "anthropic_zdr" });
  const brief = (rule: Rule) => ({ ruleId: rule.ruleId, version: rule.version, state: rule.scope.state, topic: rule.topic, phase: rule.phase, askRole: rule.askRole, effectKind: rule.effect.kind, facts: [] });
  async function aiLedger() {
    return {
      jobs: (await db.query("SELECT * FROM rule_jobs WHERE job_type LIKE 'rule_ai_%' ORDER BY id")).rows,
      usage: (await db.query("SELECT * FROM rule_usage WHERE provider='rule_ai' ORDER BY id")).rows,
      checks: (await db.query("SELECT * FROM rule_checks ORDER BY id")).rows,
    };
  }

  it.each(["catalog-id", "canonical-url"] as const)("rejects a direct owner draft before AI calls or reservation: %s", async identity => {
    const f = await fixture(identity), candidate = { ...f.rule, version: 2 }, ai = aiFor(candidate), before = await aiLedger();
    expect(await draftRule(db, actor, { requestId: crypto.randomUUID(), brief: brief(candidate), budgetBucket: "monthly",
      selections: [{ sourceId: f.sourceId, snapshotHash: hashText(text), firstParagraph: 1, lastParagraph: 1 }],
    }, env, ai)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(ai.calls).toEqual([]); expect(await aiLedger()).toEqual(before);
  });

  it.each(["catalog-id", "canonical-url"] as const)("rejects a loaded-rule check using the registry identity, not the final query: %s", async identity => {
    const f = await fixture(identity), ai = aiFor(f.rule), before = await aiLedger();
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: f.rule.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(ai.calls).toEqual([]); expect(await aiLedger()).toEqual(before);
  });

  it("rejects a candidate check without sending its public reference text", async () => {
    const f = await fixture("canonical-url"), candidate = { ...f.rule, version: 2 }, ai = aiFor(candidate);
    const item = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES($1,2,'candidate','reference-only-candidate',$2,$3,$4) RETURNING id", [candidate.ruleId, JSON.stringify(candidate), JSON.stringify(f.pack), ruleContentHash(candidate)])).rows[0];
    const before = await aiLedger();
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: item.id, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(ai.calls).toEqual([]); expect(await aiLedger()).toEqual(before);
  });

  it("checks every citation, including a catalog source after an ordinary first citation", async () => {
    const f = await fixture("ordinary", true), ai = aiFor(f.rule), before = await aiLedger();
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: f.rule.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(ai.calls).toEqual([]); expect(await aiLedger()).toEqual(before);
  });

  it("revalidates a stored retry against catalog identities without a new reservation", async () => {
    const f = await fixture("canonical-url");
    const catalogRead = vi.spyOn(catalogApi, "loadAssistanceCatalogs").mockReturnValue([]);
    let calls = 0;
    const ai = aiFor(f.rule); ai.check = async () => { calls++; throw new AIError("provider_denied"); };
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: f.rule.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: false, code: "provider_denied" });
    const job = (await db.query<{ id: string }>("SELECT id FROM rule_jobs WHERE job_type='rule_ai_check'")).rows[0], before = await aiLedger();
    catalogRead.mockReturnValue(catalogs);
    expect(await retryRuleAI(db, actor, { jobId: job.id }, env, ai)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(calls).toBe(1); expect(await aiLedger()).toEqual(before);
  });

  it("does not dispatch a system recheck of a deterministic catalog-source candidate", async () => {
    const f = await fixture("canonical-url");
    vi.setSystemTime(new Date(Date.now() + 60_000));
    expect((await changeSource(db, f)).result.status).toBe("success");
    const item = (await db.query<{ candidate: Rule }>("SELECT candidate FROM rule_review_items WHERE cause='candidate'")).rows[0];
    expect(item).toBeDefined();
    const ai = aiFor(item.candidate), before = await aiLedger();
    expect(await runQueuedSourceRechecks(db, { env, ai, now: new Date(), maxChecks: 1 })).toMatchObject({ checked: 0 });
    expect(ai.calls).toEqual([]); expect(await aiLedger()).toEqual(before);
  });

  it("preserves ordinary sources on the same host for both owner draft and check", async () => {
    const f = await fixture("ordinary"), candidate = { ...f.rule, version: 2 }, ai = aiFor(candidate);
    expect(await draftRule(db, actor, { requestId: crypto.randomUUID(), brief: brief(candidate), budgetBucket: "monthly",
      selections: [{ sourceId: f.sourceId, snapshotHash: hashText(text), firstParagraph: 1, lastParagraph: 1 }],
    }, env, ai)).toMatchObject({ ok: true });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: f.rule.ruleId, version: 1, expectedRevision: 1, budgetBucket: "monthly" }, env, ai)).toMatchObject({ ok: true, result: "pass" });
    expect(ai.calls.map(call => call.stage)).toEqual(["draft", "check"]);
  });

  it("filters catalog sources before the thirty-source picker limit", async () => {
    const f = await fixture("canonical-url");
    const expected: string[] = [];
    for (let index = 0; index < 30; index++) {
      const id = `ordinary-picker-${String(index).padStart(2, "0")}`, at = new Date(Date.now() - (index + 1) * 1000);
      expected.push(id);
      await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,last_success_at,next_due_at,health)
        VALUES($1,'https://agency.example.gov/public','Synthetic agency','public_government','Synthetic local fixture','agency.example.gov','/public',$2,$3,'healthy')`, [id, at, new Date(Date.now() + 30 * 86400000)]);
      await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES($1,$2,$3,'https://agency.example.gov/public',$4,'[]')", [id, hashText(text), text, at]);
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) VALUES($1,$2,'success',$3,$3,'allowed')", [id, hashText(text), at]);
    }
    const view = await ruleReviewOverview(db, actor, env, new Date());
    expect(view.sources.map(source => source.sourceId)).toEqual(expected);
    expect(view.sources.some(source => source.sourceId === f.sourceId)).toBe(false);
  });

  it("retains human source viewing without reinserting an explicitly selected catalog source into the AI picker", async () => {
    const f = await fixture("canonical-url");
    const detail = await ruleReviewSource(db, actor, { sourceId: f.sourceId, snapshotHash: hashText(text) }, env, new Date());
    expect(detail).toMatchObject({ text, current: true });
    const overview = await ruleReviewOverview(db, actor, env, new Date());
    const html = renderToStaticMarkup(createElement(RuleReviewPanel, { view: { ...overview, sources: [] }, filters: {}, selectedSource: detail }));
    expect(html).toContain("SYNTHETIC_REFERENCE_HUMAN_CANARY");
    expect(elements(html, "label").filter(label => label.html.includes('type="checkbox"'))).toEqual([]);
  });
});
