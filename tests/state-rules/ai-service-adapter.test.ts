import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { checkRule, draftRule } from "../../lib/state-rules/ai";
import { importStatePack } from "../../lib/state-rules/packs";
import { hashText, type Rule } from "../../lib/state-rules/model";
import { createLiveRuleAI, ruleAIAvailability } from "../../lib/state-rules/providers/ai-gateway";
import { prepareCheckRequest } from "../../lib/state-rules/ai-wire";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = {
  RULES_ADMIN_EMAIL: actor.email, RULES_LIVE_ENABLED: "true",
  RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true",
  ANTHROPIC_API_KEY: "synthetic-never-live", AI_GATEWAY_API_KEY: "synthetic-never-live-gateway",
  RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20",
};
const quote = "Ask your agent to review the public notice.";
const sourceText = quote + "\n\n" + "Adjacent public context. ".repeat(100);
const secrets = {
  rationale: "DRAFT_RATIONALE_MUST_NOT_REACH_CHECKER",
  thinking: "DRAFT_THINKING_MUST_NOT_REACH_CHECKER",
  confidence: "PRIVATE_CONFIDENCE_MUST_NOT_REACH_CHECKER",
  previousAnswer: "PREVIOUS_CHECK_ANSWER_MUST_NOT_REACH_CHECKER",
  household: "PRIVATE_HOUSEHOLD_MUST_NOT_REACH_CHECKER",
  search: "PRIVATE_SEARCH_MUST_NOT_REACH_CHECKER",
  home: "PRIVATE_HOME_MUST_NOT_REACH_CHECKER",
  listing: "PRIVATE_LISTING_MUST_NOT_REACH_CHECKER",
  document: "PRIVATE_DOCUMENT_MUST_NOT_REACH_CHECKER",
};
function fixture() {
  const pack = publicPack();
  const snapshot = pack.sources[0].snapshots[0];
  snapshot.text = sourceText; snapshot.hash = hashText(sourceText);
  const candidate: Rule = {
    ...pack.rules[0], version: 2, statement: quote, reason: "Review this public notice with your agent.",
    appliesWhen: { eq: ["home.state", "TX"] },
    citations: [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, locator: { section: "paragraphs 1-1", page: null }, quote }],
    effectiveFrom: null, effectiveTo: null, effectiveDateBasis: "unknown", effectiveAt: "as_of",
    authorityKind: "explanation", effect: { kind: "task", label: "Review public notice", requiredDocumentCode: null },
    status: "AI-drafted", reviewer: null, lastVerifiedAt: null,
  };
  pack.facts = []; pack.rules = [{ ...candidate, version: 1 }];
  const brief = { ruleId: candidate.ruleId, version: candidate.version, state: "TX", topic: candidate.topic, phase: candidate.phase, askRole: candidate.askRole, effectKind: "task" as const, facts: [] };
  const selections = [{ sourceId: pack.sources[0].sourceId, snapshotHash: snapshot.hash, firstParagraph: 1, lastParagraph: 1 }];
  return { pack, candidate, brief, selections };
}

describe("docs/specs/state-rules.md: real Messages adapter through reserved draft/check services", () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(fixture().pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now(),next_due_at=now()+interval '1 day'");
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now(),now(),'allowed' FROM rule_source_snapshots");
  });
  afterEach(async () => { vi.restoreAllMocks(); await db?.close(); });

  it("sends independent public-only check input after a real draft with private rationale and thinking canaries", async () => {
    const { candidate, brief, selections } = fixture();
    const requests: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
    const reservations: { reserved_input_tokens: number; reserved_output_tokens: number; reserved_cost_micros: number; settled_at: null }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      requests.push({ url: String(input), body, headers: new Headers(init?.headers) });
      const usage = await db.query<(typeof reservations)[number]>("SELECT u.reserved_input_tokens,u.reserved_output_tokens,u.reserved_cost_micros,u.settled_at FROM rule_usage u JOIN rule_jobs j ON j.id=u.job_id WHERE j.state='leased'");
      reservations.push(...usage.rows);
      const draft = body.model === "claude-sonnet-5-5";
      const answer = draft ? { ...candidate, appliesWhen: { rootIndex: 0, nodes: [{ op: "eq", fact: "home.state", value: "TX" }] } } : { result: "pass", findings: [] };
      return new Response(JSON.stringify({
        id: "msg_fixture", type: "message", role: "assistant", model: body.model,
        stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 200 },
        content: [
          { type: "thinking", thinking: `${secrets.rationale} ${secrets.thinking}`, signature: "synthetic" },
          { type: "text", text: JSON.stringify(answer) },
        ],
      }), { status: 200, headers: { "content-type": "application/json", "request-id": "req_service_fixture" } });
    });
    const ai = createLiveRuleAI(env, "monthly", { fetch });
    const drafted = await draftRule(db, actor, { requestId: crypto.randomUUID(), brief, selections, budgetBucket: "monthly" }, env, ai);
    expect(drafted).toMatchObject({ ok: true, result: "drafted" });
    if (!drafted.ok || !drafted.itemId) throw new Error("missing drafted candidate");
    // These are deliberately present in stored draft context, not empty fake
    // fields: forwarding draft context or a previous answer must fail this test.
    await db.query("UPDATE rule_review_items SET context=context||$2::jsonb WHERE id=$1", [drafted.itemId, JSON.stringify({
      rationale: secrets.rationale, thinking: secrets.thinking, confidence: secrets.confidence, previousAnswer: secrets.previousAnswer,
      household: { email: secrets.household }, search: { name: secrets.search }, home: { address: secrets.home },
      listing: { description: secrets.listing }, document: { content: secrets.document },
    })]);
    const checked = await checkRule(db, actor, { requestId: crypto.randomUUID(), itemId: drafted.itemId, expectedRevision: 1, budgetBucket: "monthly" }, env, ai);
    expect(checked).toMatchObject({ ok: true, result: "pass" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(requests.map(request => request.body.model)).toEqual(["claude-sonnet-5-5", "claude-opus-5-5"]);
    for (const [index, request] of requests.entries()) {
      expect(request.url).toBe("https://api.anthropic.com/v1/messages");
      expect(Object.keys(request.body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
      expect(request.body).toMatchObject({ max_tokens: 8192, output_config: { effort: index === 0 ? "low" : "medium", format: { type: "json_schema" } } });
      expect(request.headers.get("anthropic-beta")).toBeNull();
    }
    const messages = requests[1].body.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    for (const canary of Object.values(secrets)) expect(JSON.stringify(requests[1].body)).not.toContain(canary);
    const checker = JSON.parse(messages[0].content);
    expect(Object.keys(checker).sort()).toEqual(["candidate", "quotedEvidence", "schemaVersion"]);
    expect(checker.candidate).toEqual(candidate);
    expect(checker.quotedEvidence).toHaveLength(1);
    expect(checker.quotedEvidence[0].text).toBe(sourceText);
    expect(reservations).toHaveLength(2);
    for (const [index, reservation] of reservations.entries()) {
      expect(reservation.settled_at).toBeNull();
      expect(reservation.reserved_output_tokens).toBe(8192);
      expect(reservation.reserved_input_tokens).toBeLessThanOrEqual(8000);
      expect(reservation.reserved_cost_micros).toBe(reservation.reserved_input_tokens * (index === 0 ? 2 : 4) + 8192 * (index === 0 ? 10 : 20));
    }
    expect(reservations[1].reserved_input_tokens).toBeGreaterThan(4000);
    expect((await db.query("SELECT actual_cost_micros,settled_at IS NOT NULL AS settled FROM rule_usage ORDER BY reserved_at,id")).rows).toEqual([
      { actual_cost_micros: 2200, settled: true }, { actual_cost_micros: 4400, settled: true },
    ]);
    expect((await db.query("SELECT status FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted" }]);
  });

  it.each(["initial", "monthly"] as const)("rejects unmapped Gateway %s work before jobs, reservations or fetch even with all flags open", async budgetBucket => {
    const gatewayEnv = { ...env, RULES_AI_RETENTION_PATH: "gateway_zdr" };
    expect(ruleAIAvailability(gatewayEnv, budgetBucket)).toMatchObject({ enabled: false, disabledReasons: ["evidence_mapping_unverified"] });
    const fetch = vi.fn();
    const ai = createLiveRuleAI(gatewayEnv, budgetBucket, { fetch });
    const { brief, selections, candidate } = fixture();
    expect(await draftRule(db, actor, { requestId: crypto.randomUUID(), brief, selections, budgetBucket }, gatewayEnv, ai)).toMatchObject({ ok: false, code: "disabled" });
    expect(await checkRule(db, actor, { requestId: crypto.randomUUID(), ruleId: candidate.ruleId, version: 1, expectedRevision: 1, budgetBucket }, gatewayEnv, ai)).toMatchObject({ ok: false, code: "disabled" });
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("SELECT id FROM rule_jobs WHERE job_type LIKE 'rule_ai_%'")).rows).toEqual([]);
    expect((await db.query("SELECT job_id FROM rule_usage WHERE provider='rule_ai'")).rows).toEqual([]);
  });

  it("rejects private rationale on a candidate before any SDK request", () => {
    const { candidate } = fixture();
    expect(() => prepareCheckRequest({ ...candidate, rationale: secrets.rationale } as Rule, [{
      sourceId: candidate.citations[0].sourceId, snapshotHash: hashText(sourceText), text: sourceText,
      locator: candidate.citations[0].locator, start: 0, end: sourceText.length, rights: "public_government",
    }], "anthropic_zdr")).toThrow("invalid_input");
  });
});
