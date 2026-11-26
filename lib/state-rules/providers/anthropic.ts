import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { ruleAIRequestTimeoutMs } from "../../limits";
import { AIError, type AIAllowance, type AIPrivacyEvidence, type AIStageMetadata, type AIRetentionPath, type PreparedAIRequest, type RuleAI, type RuleDraftBrief, type SnapshotSection } from "../ai-types";
import { parseCheckOutput, parseDraftOutput, prepareCheckRequest, prepareDraftRequest } from "../ai-wire";
import type { Rule } from "../model";

export type AIEnvironment = Readonly<Record<string, string | undefined>>;
export type AITransportOptions = { fetch?: typeof globalThis.fetch };

export { usdToMicros } from "../ai-types";
export { ruleAIBudget, ruleAIAvailability } from "../ai-config";
import { ruleAIAvailability } from "../ai-config";

export function messagesRequestBody(prepared: PreparedAIRequest, path: AIRetentionPath) {
  const body = structuredClone(prepared.body);
  // Pure wire construction stays testable while Gateway dispatch is disabled.
  // https://vercel.com/docs/ai-gateway/models-and-providers/provider-options.md
  return path === "gateway_zdr" ? { ...body, providerOptions: { gateway: { zeroDataRetention: true, only: ["anthropic"] } } } : body;
}

function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function tokens(value: unknown): number | null { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null; }
export function messagesMetadata(prepared: PreparedAIRequest, raw: unknown, privacy: AIPrivacyEvidence, requestId?: string): AIStageMetadata {
  const stop = record(raw).stop_reason;
  const usage = record(record(raw).usage);
  const input = tokens(usage.input_tokens), output = tokens(usage.output_tokens);
  const creation = usage.cache_creation_input_tokens == null ? 0 : tokens(usage.cache_creation_input_tokens);
  const cached = usage.cache_read_input_tokens == null ? 0 : tokens(usage.cache_read_input_tokens);
  const billedInput = input === null || creation === null || cached === null ? null : input + creation + cached;
  return {
    requestedModel: privacy.requestedModel, ...(privacy.returnedModel === undefined ? {} : { returnedModel: privacy.returnedModel }),
    ...(privacy.upstreamProvider === undefined ? {} : { upstreamProvider: privacy.upstreamProvider }),
    ...(requestId && /^[A-Za-z0-9._:-]{1,200}$/.test(requestId) ? { requestId } : {}),
    usage: billedInput !== null && Number.isSafeInteger(billedInput) && output !== null ? { inputTokens: billedInput, outputTokens: output } : null,
    privacy, promptVersion: prepared.promptVersion, promptHash: prepared.promptHash, inputHash: prepared.inputHash,
    schemaVersion: prepared.schemaVersion, effort: prepared.body.output_config.effort, staticHash: prepared.staticHash,
    stopReason: stop === "end_turn" || stop === "refusal" || stop === "max_tokens" ? stop : "incomplete",
  };
}
// This boundary accepts normalized evidence for focused fixture tests. Production
// passes only the path's documented extractor/configuration; never a test override.
export function readMessagesJSON(raw: unknown, metadata: AIStageMetadata): unknown {
  const message = record(raw);
  if (message.stop_reason === "refusal") throw new AIError("refusal", metadata);
  if (message.stop_reason === "max_tokens") throw new AIError("max_tokens", metadata);
  if (message.stop_reason !== "end_turn") throw new AIError("incomplete", metadata);
  if (!metadata.usage || metadata.usage.outputTokens > 8192) throw new AIError("invalid_output", metadata);
  if (!Array.isArray(message.content)) throw new AIError("invalid_output", metadata);
  const text = message.content.filter(block => record(block).type === "text");
  // Drop thinking/redacted-thinking blocks; reject tools or other capabilities.
  if (text.length !== 1 || message.content.some(block => !["text", "thinking", "redacted_thinking"].includes(String(record(block).type)))) throw new AIError("invalid_output", metadata);
  const content = record(text[0]).text;
  if (typeof content !== "string" || Buffer.byteLength(content) > 262_144) throw new AIError("invalid_output", metadata);
  try { return JSON.parse(content); } catch { throw new AIError("invalid_output", metadata); }
}

export class AnthropicRuleAI implements RuleAI {
  private paused = false;
  constructor(protected readonly env: AIEnvironment, protected readonly allowance: AIAllowance, protected readonly options: AITransportOptions = {}) {}
  protected path: "anthropic_zdr" | "gateway_zdr" = "anthropic_zdr";
  protected evidence(raw: unknown, requestedModel: string): AIPrivacyEvidence {
    const returned = record(raw).model;
    // Direct HTTPS to Anthropic under owner-verified organization ZDR. This is
    // contractual configuration, not guessed Gateway wire evidence.
    return { requestedModel, ...(typeof returned === "string" ? { returnedModel: returned } : {}), upstreamProvider: "anthropic", zeroDataRetention: true, credentialType: "system" };
  }
  protected validateEvidence(evidence: AIPrivacyEvidence) {
    if (evidence.requestedModel !== evidence.returnedModel) throw new AIError("privacy_evidence");
  }
  private async execute(prepared: PreparedAIRequest) {
    const availability = ruleAIAvailability(this.env, this.allowance);
    if (this.paused || !availability.enabled || availability.path !== this.path) throw new AIError("disabled");
    const body = prepared.body;
    const requestBody = messagesRequestBody(prepared, this.path);
    let raw: unknown;
    let requestId: string | undefined;
    // The SDK's own timeout ends at headers. Keep a caller signal alive through
    // withResponse()'s JSON/body read, including slow or stalled response bodies.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), ruleAIRequestTimeoutMs);
    try {
      // Lazy SDK load and client construction: module import/factory/page reads
      // cannot initialize the SDK, credentials, telemetry, or a network request.
      const { default: SDK } = await import("@anthropic-ai/sdk");
      const client = new SDK({ apiKey: (this.path === "gateway_zdr" ? this.env.AI_GATEWAY_API_KEY : this.env.ANTHROPIC_API_KEY)!.trim(),
        baseURL: this.path === "gateway_zdr" ? "https://ai-gateway.vercel.sh" : "https://api.anthropic.com",
        maxRetries: 0, timeout: ruleAIRequestTimeoutMs, ...(this.options.fetch ? { fetch: this.options.fetch } : {}), logLevel: "off",
        openTelemetry: { propagation: false, traces: { enabled: false, contentMode: "metadata_only" } } });
      const response = await client.messages.create(requestBody as Anthropic.MessageCreateParamsNonStreaming, { maxRetries: 0, timeout: ruleAIRequestTimeoutMs, signal: deadline.signal }).withResponse();
      raw = response.data; requestId = response.request_id ?? undefined;
    } catch (error) {
      const failure = record(error);
      if (deadline.signal.aborted || failure.name === "APIConnectionTimeoutError" || failure.name === "AbortError" || failure.name === "TimeoutError") throw new AIError("timeout");
      if ([400, 401, 402, 403, 404, 422].includes(Number(failure.status))) throw new AIError("provider_denied");
      throw new AIError("provider_unavailable");
    } finally { clearTimeout(timer); }
    const privacy = this.evidence(raw, body.model);
    const metadata = messagesMetadata(prepared, raw, privacy, requestId);
    // Check stop_reason before touching content, including on privacy failures.
    const stop = record(raw).stop_reason;
    const stopFailure = stop === "refusal" ? "refusal" : stop === "max_tokens" ? "max_tokens" : stop !== "end_turn" ? "incomplete" : null;
    try { this.validateEvidence(privacy); }
    catch { this.paused = true; throw new AIError("privacy_evidence", metadata); }
    if (stopFailure) throw new AIError(stopFailure, metadata);
    return { json: readMessagesJSON(raw, metadata), metadata };
  }
  async draft(brief: RuleDraftBrief, sections: SnapshotSection[], schemaVersion: number) {
    this.assertEnabled();
    const { json, metadata } = await this.execute(prepareDraftRequest(brief, sections, schemaVersion, this.path));
    try { return { candidate: parseDraftOutput(json, brief, sections), metadata }; }
    catch { throw new AIError("invalid_output", metadata); }
  }
  async check(candidate: Rule, quotedEvidence: SnapshotSection[]) {
    this.assertEnabled();
    const { json, metadata } = await this.execute(prepareCheckRequest(candidate, quotedEvidence, this.path));
    try { return { ...parseCheckOutput(json, quotedEvidence), metadata }; }
    catch { throw new AIError("invalid_output", metadata); }
  }
  private assertEnabled() {
    const available = ruleAIAvailability(this.env, this.allowance);
    if (this.paused || !available.enabled || available.path !== this.path) throw new AIError("disabled");
  }
}
