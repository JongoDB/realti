import type { FactDeclaration, Rule } from "./model";
import type { ReviewFinding } from "./review-types";

export type RuleDraftBrief = {
  ruleId: string; version: number; state: string; topic: Rule["topic"]; phase: Rule["phase"];
  askRole: Rule["askRole"]; effectKind: Rule["effect"]["kind"]; facts: FactDeclaration[];
};
export type SnapshotSection = {
  sourceId: string; snapshotHash: string; text: string; locator: { section: string; page: number | null };
  start: number; end: number; rights: "public_government" | "permitted_public";
};
export type CheckerFinding = ReviewFinding;
export type AIStage = "draft" | "check";
export type AIAllowance = "initial" | "monthly";
export type AIRetentionPath = "gateway_zdr" | "anthropic_zdr";
export type AIPrivacyEvidence = {
  requestedModel: string; returnedModel?: string; upstreamProvider?: string;
  zeroDataRetention?: boolean; credentialType?: "system" | "byok";
};
export type AIStageMetadata = {
  requestedModel: string; returnedModel?: string; upstreamProvider?: string; requestId?: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  privacy: AIPrivacyEvidence; promptVersion: string; promptHash: string; inputHash: string;
  schemaVersion: number; effort: "low" | "medium"; staticHash?: string;
  stopReason?: "end_turn" | "refusal" | "max_tokens" | "incomplete";
};
export type DraftAIResult = { candidate: Rule; metadata: AIStageMetadata };
export type CheckAIResult = { result: "pass" | "mismatch" | "insufficient_evidence"; findings: CheckerFinding[]; metadata: AIStageMetadata };
export interface RuleAI {
  draft(brief: RuleDraftBrief, sections: SnapshotSection[], schemaVersion: number): Promise<DraftAIResult>;
  check(candidate: Rule, quotedEvidence: SnapshotSection[]): Promise<CheckAIResult>;
}
export type AIErrorCode = "disabled" | "input_too_large" | "invalid_input" | "invalid_output" | "version_taken" | "refusal" | "max_tokens" | "incomplete" | "privacy_evidence" | "provider_denied" | "provider_unavailable" | "timeout";
// Never retain an SDK error/cause: it can contain credentials and source content.
export class AIError extends Error {
  readonly code: AIErrorCode;
  readonly metadata?: AIStageMetadata;
  readonly bounds?: { inputTokenUpperBound: number; limit: number };
  constructor(code: AIErrorCode, metadata?: AIStageMetadata, bounds?: { inputTokenUpperBound: number; limit: number }) {
    super(code); this.name = "AIError"; this.code = code; this.metadata = metadata; this.bounds = bounds;
  }
}
export function usdToMicros(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 0;
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(raw);
  if (!match) throw new AIError("invalid_input");
  const micros = BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) throw new AIError("invalid_input");
  return Number(micros);
}
export type PreparedAIRequest = {
  stage: AIStage; body: {
    model: string; max_tokens: number; system: string;
    messages: { role: "user"; content: string }[];
    output_config: { effort: "low" | "medium"; format: { type: "json_schema"; schema: Record<string, unknown> } };
  };
  inputTokenUpperBound: number; reservedCostMicros: number; promptVersion: string;
  promptHash: string; inputHash: string; schemaVersion: number; staticHash: string;
  staticInputTokenUpperBound: number; variableInputByteUpperBound: number;
};
