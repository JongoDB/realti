import { describe, expect, it, vi } from "vitest";
import { hashText, type Rule } from "../../lib/state-rules/model";
import type { SnapshotSection } from "../../lib/state-rules/ai-types";

const sdk = vi.hoisted(() => ({ loaded: vi.fn(), constructor: vi.fn(), create: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => {
  sdk.loaded();
  return { default: class {
    messages = { create: sdk.create };
    constructor(options: unknown) { sdk.constructor(options); }
  } };
});

describe("docs/specs/state-rules.md: lazy SDK and explicit request limits", () => {
  it("imports/constructs nothing until an enabled bounded request; SDK retries stay off", async () => {
    vi.stubEnv("ANTHROPIC_OPEN_TELEMETRY", "true");
    vi.stubEnv("ANTHROPIC_OPEN_TELEMETRY_TRACES_CONTENT_MODE", "content");
    vi.stubEnv("ANTHROPIC_OPEN_TELEMETRY_PROPAGATION", "true");
    const { createLiveRuleAI } = await import("../../lib/state-rules/providers/ai-gateway");
    const text = "Review the public notice.";
    const section: SnapshotSection = { sourceId: "public", snapshotHash: hashText(text), text, locator: { section: "Notice", page: null }, start: 0, end: text.length, rights: "public_government" };
    const rule: Rule = { ruleId: "PA.notice", version: 1, statement: text, reason: text, appliesWhen: { all: [] }, scope: { state: "PA" }, citations: [{ sourceId: section.sourceId, snapshotHash: section.snapshotHash, locator: section.locator, quote: text }], effectiveFrom: null, effectiveTo: null, effectiveDateBasis: "unknown", effectiveAt: "as_of", lastVerifiedAt: null, status: "AI-drafted", reviewer: null, authorityKind: "explanation", topic: "disclosure", phase: "pre_offer", askRole: "agent", effect: { kind: "task", label: text, requiredDocumentCode: null }, replacesRuleIds: [] };
    const disabled = createLiveRuleAI({}, "monthly");
    expect(sdk.loaded).not.toHaveBeenCalled();
    await expect(disabled.check(rule, [section])).rejects.toMatchObject({ code: "disabled" });
    expect(sdk.loaded).not.toHaveBeenCalled();
    const gateway = createLiveRuleAI({ RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "gateway_zdr", RULES_AI_RETENTION_VERIFIED: "true", AI_GATEWAY_API_KEY: "synthetic-gateway-key", RULES_AI_MONTHLY_BUDGET_USD: "20" }, "monthly");
    await expect(gateway.check(rule, [section])).rejects.toMatchObject({ code: "disabled" });
    expect(sdk.loaded).not.toHaveBeenCalled();
    expect(sdk.constructor).not.toHaveBeenCalled();
    const fetch = vi.fn();
    const enabled = createLiveRuleAI({ RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic-key", RULES_AI_MONTHLY_BUDGET_USD: "20" }, "monthly", { fetch });
    expect(sdk.loaded).not.toHaveBeenCalled();
    sdk.create.mockReturnValue({ withResponse: async () => ({ data: { model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: '{"result":"pass","findings":[]}' }] }, request_id: "req_fixture" }) });
    expect((await enabled.check(rule, [section])).result).toBe("pass");
    expect(sdk.loaded).toHaveBeenCalledTimes(1);
    expect(sdk.constructor).toHaveBeenCalledWith({ apiKey: "synthetic-key", baseURL: "https://api.anthropic.com", maxRetries: 0, timeout: 150000, fetch, logLevel: "off", openTelemetry: { propagation: false, traces: { enabled: false, contentMode: "metadata_only" } } });
    expect(sdk.create).toHaveBeenCalledTimes(1);
    expect(sdk.create.mock.calls[0][1]).toMatchObject({ maxRetries: 0, timeout: 150000 });
    expect(sdk.create.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    vi.unstubAllEnvs();
  });
});
