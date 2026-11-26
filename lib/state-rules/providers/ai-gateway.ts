import "server-only";
import { AIError, type AIAllowance, type AIPrivacyEvidence, type RuleAI } from "../ai-types";
import { AnthropicRuleAI, ruleAIAvailability, type AIEnvironment, type AITransportOptions } from "./anthropic";
export { ruleAIAvailability, ruleAIBudget, usdToMicros } from "./anthropic";

// Only $.model is documented for raw Messages. Do not infer provider, ZDR or
// credentials from request settings, headers, model names or AI SDK metadata.
// https://vercel.com/docs/ai-gateway/sdks-and-apis/anthropic-messages-api/messages.md
export function extractMessagesEvidence(raw: unknown, requestedModel: string): AIPrivacyEvidence {
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { requestedModel, ...(typeof body.model === "string" ? { returnedModel: body.model } : {}) };
}
export function validateGatewayEvidence(evidence: AIPrivacyEvidence) {
  if (!["anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5"].includes(evidence.requestedModel) || evidence.returnedModel !== evidence.requestedModel || evidence.upstreamProvider !== "anthropic" || evidence.zeroDataRetention !== true || evidence.credentialType !== "system") throw new AIError("privacy_evidence");
}
export class GatewayRuleAI extends AnthropicRuleAI {
  protected override path = "gateway_zdr" as const;
  protected override evidence(raw: unknown, requestedModel: string) { return extractMessagesEvidence(raw, requestedModel); }
  protected override validateEvidence(evidence: AIPrivacyEvidence) { validateGatewayEvidence(evidence); }
}
// Service callers authorize the owner and persist the per-attempt reservation.
// The factory repeats configuration gates; there is no memory/test metadata bypass.
export function createLiveRuleAI(env: AIEnvironment, allowance: AIAllowance, options: AITransportOptions = {}): RuleAI {
  const path = ruleAIAvailability(env, allowance).path;
  return path === "gateway_zdr" ? new GatewayRuleAI(env, allowance, options) : new AnthropicRuleAI(env, allowance, options);
}
