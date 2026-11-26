import { describe, expect, it, vi } from "vitest";
import { prepareDraftRequest, prepareCheckRequest, reconstructCondition, draftProviderSchemas, checkProviderSchema, parseDraftOutput, parseCheckOutput, calculateAIInputBound, EMPTY_STATIC_TOKEN_PINS, validateDraftCandidate } from "../../lib/state-rules/ai-wire";
import { extractMessagesEvidence, validateGatewayEvidence, createLiveRuleAI } from "../../lib/state-rules/providers/ai-gateway";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
import type { RuleDraftBrief, SnapshotSection } from "../../lib/state-rules/ai-types";
import { hashText, type Rule } from "../../lib/state-rules/model";
import { ruleCheckInputTokens, ruleCheckReservedCostMicros } from "../../lib/limits";

const text = "Ask your agent to review the public notice.";
const section: SnapshotSection = { sourceId: "public", snapshotHash: hashText(text), text, locator: { section: "Notice", page: null }, start: 0, end: text.length, rights: "public_government" };
const brief: RuleDraftBrief = { ruleId: "PA.notice", version: 1, state: "PA", topic: "disclosure", phase: "pre_offer", askRole: "agent", effectKind: "task", facts: [] };
const candidate: Rule = { ruleId: brief.ruleId, version: 1, statement: text, reason: "Review the public notice.", appliesWhen: { eq: ["home.state", "PA"] }, scope: { state: "PA" }, citations: [{ sourceId: section.sourceId, snapshotHash: section.snapshotHash, locator: section.locator, quote: text }], effectiveFrom: null, effectiveTo: null, effectiveDateBasis: "unknown", effectiveAt: "as_of", lastVerifiedAt: null, status: "AI-drafted", reviewer: null, authorityKind: "explanation", topic: "disclosure", phase: "pre_offer", askRole: "agent", effect: { kind: "task", label: "Review public notice", requiredDocumentCode: null }, replacesRuleIds: [] };
const wireCandidate = () => ({ ...candidate, appliesWhen: { rootIndex: 0, nodes: [{ op: "eq", fact: "home.state", value: "PA" }] } });

describe("docs/specs/state-rules.md: strict one-rule AI providers", () => {
  it("bounds draft and check locally including static schemas and Unicode bytes", () => {
    const draft = prepareDraftRequest(brief, [section], 1);
    const check = prepareCheckRequest(candidate, [section]);
    expect(draft.reservedCostMicros).toBe(draft.inputTokenUpperBound * 2 + 8192 * 10);
    expect(check.reservedCostMicros).toBe(check.inputTokenUpperBound * 4 + 8192 * 20);
    expect(draft.reservedCostMicros).toBeLessThanOrEqual(97920);
    expect(check.reservedCostMicros).toBeLessThanOrEqual(195840);
    expect(draft.inputTokenUpperBound).toBeLessThanOrEqual(8000);
    expect(check.inputTokenUpperBound).toBeLessThanOrEqual(8000);
    expect(() => prepareDraftRequest(brief, [{ ...section, text: "😀".repeat(8000), end: 16000 }], 1)).toThrow("input_too_large");
  });
  it("admits checks between 4,000 and 8,000 bytes while reserving the full reviewed output cap", () => {
    expect(ruleCheckInputTokens).toBe(8000);
    expect(ruleCheckReservedCostMicros).toBe(8000 * 4 + 8192 * 20);
    const expanded = { ...section, text: text + " Adjacent public context.".repeat(100) };
    expanded.end = expanded.text.length;
    const check = prepareCheckRequest(candidate, [expanded]);
    expect(check.inputTokenUpperBound).toBeGreaterThan(4000);
    expect(check.inputTokenUpperBound).toBeLessThanOrEqual(8000);
    expect(check.variableInputByteUpperBound).toBeGreaterThan(Buffer.byteLength(expanded.text));
    expect(check.reservedCostMicros).toBe(check.inputTokenUpperBound * 4 + 8192 * 20);
    expect(check.reservedCostMicros).toBeLessThanOrEqual(ruleCheckReservedCostMicros);
    const oversized = { ...expanded, text: text + "😀".repeat(2000), end: text.length + 4000 };
    expect(() => prepareCheckRequest(candidate, [oversized])).toThrow("input_too_large");
  });
  it("rejects private objects and unknown keys before creating a request", () => {
    expect(() => prepareDraftRequest({ ...brief, household: { email: "private" } } as RuleDraftBrief, [section], 1)).toThrow("invalid_input");
    expect(() => prepareCheckRequest({ ...candidate, rationale: "draft conversation" } as Rule, [section])).toThrow("invalid_input");
    expect(() => prepareDraftRequest(brief, [{ ...section, rights: "members_only" } as unknown as SnapshotSection], 1)).toThrow("invalid_input");
  });
  it("rejects contradictory or misnamespaced declarations before any request", () => {
    for (const fact of [
      { key: "terms.days", type: "integer", label: "Days", askRole: "agent", min: 10, max: 1 },
      { key: "money.price", type: "boolean", label: "Price", askRole: "title" },
      { key: "terms.choice", type: "enum", label: "Choice", askRole: "agent", values: ["yes", "yes"] },
    ]) expect(() => prepareDraftRequest({ ...brief, facts: [fact] } as RuleDraftBrief, [section], 1)).toThrow("invalid_input");
  });
  it("keeps static provider schemas free of recursive references and unsupported constraints", () => {
    for (const schema of [...Object.values(draftProviderSchemas), checkProviderSchema]) {
      const walk = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        for (const [key, item] of Object.entries(value)) {
          expect(["oneOf", "minimum", "maximum", "minLength", "maxLength", "multipleOf", "minItems", "maxItems", "uniqueItems", "prefixItems"]).not.toContain(key);
          if (key === "type") expect(Array.isArray(item)).toBe(false);
          if (key === "additionalProperties") expect(item).toBe(false);
          walk(item);
        }
      };
      walk(schema);
      expect(JSON.stringify(schema)).not.toContain(section.text);
      const definitions = (schema.$defs ?? {}) as Record<string, unknown>;
      const visit = (value: unknown, stack = new Set<string>()) => {
        if (Array.isArray(value)) { value.forEach(item => visit(item, stack)); return; }
        if (!value || typeof value !== "object") return;
        const object = value as Record<string, unknown>;
        if (typeof object.$ref === "string") {
          expect(object.$ref.startsWith("#/$defs/")).toBe(true);
          const name = object.$ref.slice(8);
          expect(definitions[name]).toBeDefined();
          expect(stack.has(name)).toBe(false);
          visit(definitions[name], new Set([...stack, name]));
        }
        if (object.properties) expect(Object.hasOwn(object.properties, "$ref")).toBe(false);
        for (const [key, item] of Object.entries(object)) if (key !== "$ref" && key !== "$defs") visit(item, stack);
      };
      visit(schema);
    }
  });
  it("pins only the exact static SHA; unknown hashes use bytes and variable data always uses bytes", () => {
    const prepared = prepareDraftRequest(brief, [section], 1);
    const fallback = calculateAIInputBound(prepared.body);
    expect(EMPTY_STATIC_TOKEN_PINS).toEqual({});
    expect(fallback.inputTokenUpperBound).toBe(fallback.staticInputTokenUpperBound + fallback.variableInputByteUpperBound);
    const pinned = calculateAIInputBound(prepared.body, { [fallback.staticHash]: 100 });
    expect(pinned.staticInputTokenUpperBound).toBe(612);
    expect(pinned.variableInputByteUpperBound).toBe(fallback.variableInputByteUpperBound);
    const changed = structuredClone(prepared.body); changed.system += "changed";
    expect(calculateAIInputBound(changed, { [fallback.staticHash]: 100 }).staticInputTokenUpperBound).toBeGreaterThan(612);
    const longer = structuredClone(prepared.body); longer.messages[0].content += "😀";
    expect(calculateAIInputBound(longer, { [fallback.staticHash]: 100 }).variableInputByteUpperBound).toBe(pinned.variableInputByteUpperBound + 4);
    expect(calculateAIInputBound(longer).staticHash).toBe(fallback.staticHash);
    const changedSchema = structuredClone(prepared.body); changedSchema.output_config.format.schema = { type: "object", additionalProperties: false, properties: {}, required: [] };
    expect(calculateAIInputBound(changedSchema, { [fallback.staticHash]: 100 }).staticHash).not.toBe(fallback.staticHash);
    expect(calculateAIInputBound(prepared.body, { [fallback.staticHash]: -1 })).toEqual(fallback);
    const reordered = structuredClone(prepared.body);
    reordered.output_config = { format: reordered.output_config.format, effort: reordered.output_config.effort };
    expect(calculateAIInputBound(reordered).staticHash).not.toBe(fallback.staticHash);
    const otherModel = structuredClone(prepared.body); otherModel.model = "claude-sonnet-5-5";
    expect(calculateAIInputBound(otherModel).staticHash).not.toBe(fallback.staticHash);
  });
  it("prepares actual approved path/model identity before the reservation", () => {
    const direct = prepareDraftRequest(brief, [section], 1, "anthropic_zdr");
    expect(direct.body.model).toBe("claude-sonnet-5-5");
    expect(prepareCheckRequest(candidate, [section], "anthropic_zdr").body.model).toBe("claude-opus-5-5");
    expect(direct.staticHash).not.toBe(prepareDraftRequest(brief, [section], 1, "gateway_zdr").staticHash);
  });
  it("ships per-effect static schemas with no fake counts and rejects tax before a reservation", () => {
    expect(Object.keys(draftProviderSchemas).sort()).toEqual(["fact", "fee", "period", "task", "tax"]);
    expect(() => prepareDraftRequest({ ...brief, effectKind: "tax" }, [section], 1)).toThrow("input_too_large");
  });
  it("freezes compiled schemas so callers cannot mutate later request/pin identity", () => {
    for (const schema of [...Object.values(draftProviderSchemas), checkProviderSchema]) expect(Object.isFrozen(schema)).toBe(true);
  });
  it("reconstructs flat AST and rejects cycles, unused nodes, bad indexes, undeclared facts and depth", () => {
    expect(reconstructCondition(wireCandidate().appliesWhen, [])).toEqual(candidate.appliesWhen);
    for (const ast of [
      { rootIndex: 0, nodes: [{ op: "not", child: 0 }] },
      { rootIndex: 0, nodes: [{ op: "all", children: [] }, { op: "all", children: [] }] },
      { rootIndex: 0, nodes: [{ op: "not", child: 3 }] },
      { rootIndex: 0, nodes: [{ op: "eq", fact: "terms.secret", value: true }] },
      { rootIndex: 0, nodes: Array.from({ length: 11 }, (_, i) => i === 10 ? { op: "all", children: [] } : { op: "not", child: i + 1 }) },
    ]) expect(() => reconstructCondition(ast, [])).toThrow("invalid_output");
  });
  it("accepts one locally valid candidate and rejects arrays, unknown fields and forged quotes", () => {
    expect(parseDraftOutput(wireCandidate(), brief, [section])).toEqual(candidate);
    for (const output of [[wireCandidate()], { ...wireCandidate(), confidence: 1 }, { ...wireCandidate(), citations: [{ ...candidate.citations[0], quote: "invented" }] }]) expect(() => parseDraftOutput(output, brief, [section])).toThrow("invalid_output");
  });
  it("applies the same declared-fact checks to an AST candidate from memory or the service", () => {
    expect(() => validateDraftCandidate({ ...candidate, appliesWhen: { eq: ["terms.undeclared", true] } }, brief, [section])).toThrow("invalid_output");
  });
  it("strictly validates checker findings and does not accept pass with findings", () => {
    expect(parseCheckOutput({ result: "pass", findings: [] }, [section])).toEqual({ result: "pass", findings: [] });
    expect(() => parseCheckOutput({ result: "pass", findings: [], rationale: "secret" }, [section])).toThrow("invalid_output");
  });
  it("extracts only documented raw Messages model, never invented routing metadata", () => {
    expect(extractMessagesEvidence({ model: "anthropic/claude-sonnet-5.5", providerMetadata: { gateway: { provider: "anthropic", enabledZeroDataRetention: true } }, gateway: { credentialType: "system" } }, "anthropic/claude-sonnet-5.5")).toEqual({ requestedModel: "anthropic/claude-sonnet-5.5", returnedModel: "anthropic/claude-sonnet-5.5" });
  });
  it("accepts complete normalized evidence and fails closed for every missing or wrong privacy field", () => {
    const evidence = { requestedModel: "anthropic/claude-sonnet-5.5", returnedModel: "anthropic/claude-sonnet-5.5", upstreamProvider: "anthropic", zeroDataRetention: true, credentialType: "system" as const };
    expect(() => validateGatewayEvidence(evidence)).not.toThrow();
    for (const field of Object.keys(evidence)) {
      const bad = { ...evidence }; delete bad[field as keyof typeof bad];
      expect(() => validateGatewayEvidence(bad)).toThrow("privacy_evidence");
    }
    for (const change of [{ returnedModel: "other" }, { upstreamProvider: "other" }, { zeroDataRetention: false }, { credentialType: "byok" as const }]) expect(() => validateGatewayEvidence({ ...evidence, ...change })).toThrow("privacy_evidence");
  });
  it("missing live interlocks make zero calls", async () => {
    const fetch = vi.fn();
    for (const env of [{}, { RULES_LIVE_ENABLED: "true" }, { RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "gateway_zdr", AI_GATEWAY_API_KEY: "synthetic", RULES_AI_RETENTION_VERIFIED: "true" }]) {
      const ai = createLiveRuleAI(env, "initial", { fetch });
      await expect(ai.draft(brief, [section], 1)).rejects.toMatchObject({ code: "disabled" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("memory fake records independent strict requests without network", async () => {
    const ai = new MemoryRuleAI({ candidate, result: "mismatch", findings: [] });
    expect((await ai.draft(brief, [section], 1)).candidate).toEqual(candidate);
    expect((await ai.check(candidate, [section])).result).toBe("mismatch");
    expect(ai.calls.map(call => call.stage)).toEqual(["draft", "check"]);
  });
  it("the memory checker receives the same public projection as the live checker", async () => {
    const ai = new MemoryRuleAI({ candidate, result: "pass", findings: [] });
    await ai.check({ ...candidate, status: "Confirmed", reviewer: { userId: "PRIVATE_ACCOUNT", displayName: "PRIVATE_NAME", confirmedAt: "2026-11-25T12:00:00Z", basis: "Owner review" } }, [section]);
    expect(JSON.stringify(ai.calls)).not.toContain("PRIVATE");
    expect(ai.calls[0]).toMatchObject({ candidate: { reviewer: null, lastVerifiedAt: null, status: "AI-drafted" } });
  });
});
