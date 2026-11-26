import type { Rule } from "../model";
import { parseCheckOutput, prepareCheckRequest, prepareDraftRequest, validateDraftCandidate } from "../ai-wire";
import type { AIRetentionPath, AIStageMetadata, CheckAIResult, CheckerFinding, RuleAI, RuleDraftBrief, SnapshotSection } from "../ai-types";

// Explicit synthetic fake; live factory never selects it or injects its evidence.
export class MemoryRuleAI implements RuleAI {
  readonly calls: Array<{ stage: "draft"; brief: RuleDraftBrief; sections: SnapshotSection[]; schemaVersion: number } | { stage: "check"; candidate: Rule; quotedEvidence: SnapshotSection[] }> = [];
  constructor(private readonly fixture: { candidate: Rule; result: CheckAIResult["result"]; findings: CheckerFinding[]; usage?: { inputTokens: number; outputTokens: number }; path?: AIRetentionPath }) {}
  private metadata(prepared: ReturnType<typeof prepareDraftRequest>): AIStageMetadata {
    const requestedModel = prepared.body.model;
    return { requestedModel, returnedModel: requestedModel, upstreamProvider: "anthropic", requestId: "memory-fixture",
      privacy: { requestedModel, returnedModel: requestedModel, upstreamProvider: "anthropic", zeroDataRetention: true, credentialType: "system" },
      usage: this.fixture.usage ?? { inputTokens: 1, outputTokens: 1 }, promptVersion: prepared.promptVersion,
      promptHash: prepared.promptHash, inputHash: prepared.inputHash, schemaVersion: prepared.schemaVersion, effort: prepared.body.output_config.effort, staticHash: prepared.staticHash };
  }
  async draft(brief: RuleDraftBrief, sections: SnapshotSection[], schemaVersion: number) {
    const prepared = prepareDraftRequest(brief, sections, schemaVersion, this.fixture.path);
    this.calls.push({ stage: "draft", brief: structuredClone(brief), sections: structuredClone(sections), schemaVersion });
    return { candidate: validateDraftCandidate(structuredClone(this.fixture.candidate), brief, sections), metadata: this.metadata(prepared) };
  }
  async check(candidate: Rule, quotedEvidence: SnapshotSection[]) {
    const prepared = prepareCheckRequest(candidate, quotedEvidence, this.fixture.path);
    const payload = JSON.parse(prepared.body.messages[0].content) as { candidate: Rule; quotedEvidence: SnapshotSection[] };
    this.calls.push({ stage: "check", candidate: payload.candidate, quotedEvidence: payload.quotedEvidence });
    return { ...parseCheckOutput({ result: this.fixture.result, findings: structuredClone(this.fixture.findings) }, quotedEvidence), metadata: this.metadata(prepared) };
  }
}
