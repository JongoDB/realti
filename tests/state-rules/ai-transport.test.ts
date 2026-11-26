import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveRuleAI, validateGatewayEvidence } from "../../lib/state-rules/providers/ai-gateway";
import { messagesMetadata, readMessagesJSON } from "../../lib/state-rules/providers/anthropic";
import { prepareCheckRequest } from "../../lib/state-rules/ai-wire";
import { hashText, type Rule } from "../../lib/state-rules/model";
import type { AIPrivacyEvidence, SnapshotSection } from "../../lib/state-rules/ai-types";

const text = "Ask your agent to review the public notice.";
const section: SnapshotSection = { sourceId: "public", snapshotHash: hashText(text), text, locator: { section: "Notice", page: null }, start: 0, end: text.length, rights: "public_government" };
const candidate: Rule = { ruleId: "PA.notice", version: 1, statement: text, reason: "Review the public notice.", appliesWhen: { eq: ["home.state", "PA"] }, scope: { state: "PA" }, citations: [{ sourceId: section.sourceId, snapshotHash: section.snapshotHash, locator: section.locator, quote: text }], effectiveFrom: null, effectiveTo: null, effectiveDateBasis: "unknown", effectiveAt: "as_of", lastVerifiedAt: null, status: "AI-drafted", reviewer: null, authorityKind: "explanation", topic: "disclosure", phase: "pre_offer", askRole: "agent", effect: { kind: "task", label: "Review public notice", requiredDocumentCode: null }, replacesRuleIds: [] };
const env = { RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-unit-key", AI_GATEWAY_API_KEY: "synthetic-gateway-key", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
const message = (overrides: Record<string, unknown> = {}) => ({ id: "msg_fixture", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 700, output_tokens: 4000 }, content: [{ type: "thinking", thinking: "never persist or forward this" }, { type: "text", text: '{"result":"pass","findings":[]}' }], ...overrides });
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_fixture" } });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("docs/specs/state-rules.md: Messages transport and privacy", () => {
  it("aborts and settles a body stalled after response headers within the 150-second deadline", async () => {
    vi.useFakeTimers();
    let body: ReadableStreamDefaultController<Uint8Array> | undefined;
    let signal: AbortSignal | undefined;
    let headersReady!: () => void;
    const headers = new Promise<void>(resolve => { headersReady = resolve; });
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      const stream = new ReadableStream<Uint8Array>({ start(controller) {
        body = controller;
        signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")), { once: true });
      } });
      headersReady();
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    });
    const pending = createLiveRuleAI(env, "monthly", { fetch }).check(candidate, [section]).catch(error => error);
    try {
      await headers;
      await vi.advanceTimersByTimeAsync(0);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(150000);
      expect(signal?.aborted).toBe(true);
      expect(await pending).toMatchObject({ code: "timeout" });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      body?.error(new DOMException("fixture cleanup", "AbortError"));
      await pending;
    }
  });
  it("uses the official SDK with exact direct model/effort/schema and no forbidden controls", async () => {
    const fetch = vi.fn(async () => response(message()));
    const ai = createLiveRuleAI(env, "monthly", { fetch });
    const result = await ai.check(candidate, [section]);
    expect(result.result).toBe("pass");
    expect(result.metadata).toMatchObject({ requestedModel: "claude-opus-5-5", returnedModel: "claude-opus-5-5", upstreamProvider: "anthropic", requestId: "req_fixture", usage: { inputTokens: 700, outputTokens: 4000 }, effort: "medium" });
    expect(JSON.stringify(result)).not.toContain("never persist");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: "claude-opus-5-5", max_tokens: 8192, output_config: { effort: "medium", format: { type: "json_schema" } }, messages: [{ role: "user" }] });
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(new Headers(init.headers).get("anthropic-beta")).toBeNull();
    expect(body.messages).toHaveLength(1);
  });
  it("drafts exactly one Sonnet low-effort rule without tools or assistant prefill", async () => {
    const wire = { ...candidate, appliesWhen: { rootIndex: 0, nodes: [{ op: "eq", fact: "home.state", value: "PA" }] } };
    const fetch = vi.fn(async () => response(message({ model: "claude-sonnet-5-5", content: [{ type: "text", text: JSON.stringify(wire) }] })));
    const ai = createLiveRuleAI(env, "initial", { fetch });
    const result = await ai.draft({ ruleId: "PA.notice", version: 1, state: "PA", topic: "disclosure", phase: "pre_offer", askRole: "agent", effectKind: "task", facts: [] }, [section], 1);
    expect(result.candidate).toEqual(candidate);
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.output_config.effort).toBe("low");
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe("user");
  });
  it("oversized input makes zero SDK/fetch calls even with every live interlock present", async () => {
    const fetch = vi.fn();
    const large = { ...section, text: text + "😀".repeat(2000), end: text.length + 4000 };
    await expect(createLiveRuleAI(env, "monthly", { fetch }).check(candidate, [large])).rejects.toMatchObject({ code: "input_too_large" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("a refused or truncated billed response retains its usage without parsing text", async () => {
    for (const stop_reason of ["refusal", "max_tokens"]) {
      const fetch = vi.fn(async () => response(message({ stop_reason, content: [{ type: "text", text: "SECRET INVALID CONTENT" }] })));
      const failure = await createLiveRuleAI(env, "monthly", { fetch }).check(candidate, [section]).catch(error => error);
      expect(failure).toMatchObject({ code: stop_reason, metadata: { usage: { inputTokens: 700, outputTokens: 4000 } } });
      expect(JSON.stringify(failure)).not.toContain("SECRET");
    }
  });
  it("sends top-level Gateway hard filters and fails closed on documented raw response lacking privacy evidence", async () => {
    const fetch = vi.fn(async () => response(message({ model: "anthropic/claude-opus-5.5", providerMetadata: { gateway: { provider: "anthropic", enabledZeroDataRetention: true, credentialType: "system" } } })));
    const ai = createLiveRuleAI({ ...env, RULES_AI_RETENTION_PATH: "gateway_zdr" }, "monthly", { fetch });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "privacy_evidence", metadata: { usage: { inputTokens: 700, outputTokens: 4000 }, privacy: { requestedModel: "anthropic/claude-opus-5.5", returnedModel: "anthropic/claude-opus-5.5" } } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai-gateway.vercel.sh/v1/messages");
    expect(JSON.parse(String(init.body))).toMatchObject({ providerOptions: { gateway: { zeroDataRetention: true, only: ["anthropic"] } } });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "disabled" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["refusal", "max_tokens", null])("missing Gateway privacy evidence pauses even a %s response", async stop_reason => {
    const fetch = vi.fn(async () => response(message({ model: "anthropic/claude-opus-5.5", stop_reason, content: [{ type: "text", text: "SECRET INVALID OUTPUT" }] })));
    const ai = createLiveRuleAI({ ...env, RULES_AI_RETENTION_PATH: "gateway_zdr" }, "monthly", { fetch });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "privacy_evidence" });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "disabled" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([400, 401, 402, 403, 404, 422, 429, 500, 503])("HTTP %s makes one attempt and exposes no provider body", async status => {
    const fetch = vi.fn(async () => response({ type: "error", error: { type: "fixture", message: "SECRET PRIVATE SOURCE" } }, status));
    const ai = createLiveRuleAI(env, "monthly", { fetch });
    const failure = await ai.check(candidate, [section]).catch(error => error);
    expect(failure.code).toBe([429, 500, 503].includes(status) ? "provider_unavailable" : "provider_denied");
    expect(String(failure)).not.toContain("SECRET");
    expect(failure.cause).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["refusal", "max_tokens", null, "pause_turn", "tool_use"])("rejects stop reason %s before reading content", reason => {
    const prepared = prepareCheckRequest(candidate, [section]);
    const raw = { ...message(), stop_reason: reason, get content(): never { throw new Error("content was read"); } };
    const privacy: AIPrivacyEvidence = { requestedModel: prepared.body.model, returnedModel: prepared.body.model, upstreamProvider: "anthropic", zeroDataRetention: true, credentialType: "system" };
    const metadata = messagesMetadata(prepared, raw, privacy);
    expect(() => readMessagesJSON(raw, metadata)).toThrow(reason === "refusal" || reason === "max_tokens" ? reason : "incomplete");
  });
  it("rejects wrong returned direct model and stops further requests", async () => {
    const fetch = vi.fn(async () => response(message({ model: "claude-sonnet-5-5" })));
    const ai = createLiveRuleAI(env, "monthly", { fetch });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "privacy_evidence" });
    await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "disabled" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects incomplete and untrusted structured outputs while retaining all billed output", async () => {
    for (const content of [[], [{ type: "text", text: "[]" }], [{ type: "text", text: '{"result":"pass","findings":[],"extra":1}' }], [{ type: "text", text: "{}" }, { type: "text", text: "{}" }], [{ type: "tool_use", id: "x" }]]) {
      const fetch = vi.fn(async () => response(message({ content })));
      await expect(createLiveRuleAI(env, "monthly", { fetch }).check(candidate, [section])).rejects.toMatchObject({ code: "invalid_output", metadata: { usage: { inputTokens: 700, outputTokens: 4000 } } });
    }
  });
  it("drops all thinking blocks and never interprets their JSON as an answer", () => {
    const prepared = prepareCheckRequest(candidate, [section]);
    const privacy: AIPrivacyEvidence = { requestedModel: prepared.body.model, returnedModel: prepared.body.model, upstreamProvider: "anthropic", zeroDataRetention: true, credentialType: "system" };
    validateGatewayEvidence(privacy);
    const raw = message();
    const metadata = messagesMetadata(prepared, raw, privacy);
    expect(readMessagesJSON(raw, metadata)).toEqual({ result: "pass", findings: [] });
    expect(metadata.usage!.outputTokens).toBe(4000);
  });
  it("importing/factory construction and disabled calls never contact a provider", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      await import("../../lib/state-rules/providers/ai-gateway");
      await import("../../lib/state-rules/providers/anthropic");
      const ai = createLiveRuleAI({}, "monthly");
      await expect(ai.check(candidate, [section])).rejects.toMatchObject({ code: "disabled" });
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});
