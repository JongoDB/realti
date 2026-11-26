import { describe, expect, it } from "vitest";
import { logEvent } from "../../lib/log";
import { buildErrorEvent, createErrorTransport } from "../../lib/observability/sentry";
import { AIError, type AIErrorCode } from "../../lib/state-rules/ai-types";
import { captureLogStreams } from "../helpers/log-streams";

const hash = "a".repeat(64);
const canary = "PRIVATE_PROMPT_SOURCE_RESPONSE_COT_key@example.invalid";
const events = ["rules.ai_drafted", "rules.ai_checked", "rules.ai_failed", "rules.status_changed"] as const;
const aiCodes: AIErrorCode[] = ["disabled", "input_too_large", "invalid_input", "invalid_output", "refusal", "max_tokens", "incomplete", "privacy_evidence", "provider_denied", "provider_unavailable", "timeout"];
const reviewCodes = ["ambiguous_quote", "version_exists", "allowance_scope", "attempt_limit", "billing_unsettled", "check_not_passed", "content_mismatch", "dates_missing", "evidence_missing", "evidence_stale", "invalid_transition", "item_resolved", "quote_invalid", "retired_rule", "stale_check", "stale_rule", "unresolved_finding"];

function line(entry: Parameters<typeof logEvent>[0]) {
  const lines: string[] = [];
  logEvent(entry, value => lines.push(value));
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]) as Record<string, unknown>;
}

describe("docs/specs/state-rules.md · RLT-38 operational log privacy", () => {
  it("writes AI successes/status to stdout and warnings/errors to stderr with fixed messages", () => {
    const streams = captureLogStreams();
    try {
      logEvent({ event: "rules.ai_drafted", msg: canary });
      logEvent({ event: "rules.ai_checked", msg: canary });
      logEvent({ event: "rules.status_changed", msg: canary });
      logEvent({ event: "rules.ai_failed", level: "warn", msg: canary });
      logEvent({ event: "rules.ai_failed", level: "error", msg: canary });
      expect(streams.stdout.mock.calls.map(([value]) => JSON.parse(String(value)).event)).toEqual(["rules.ai_drafted", "rules.ai_checked", "rules.status_changed"]);
      expect(streams.stderr.mock.calls.map(([value]) => JSON.parse(String(value)).level)).toEqual(["warn", "error"]);
      expect(streams.lines()).toHaveLength(5);
      expect(streams.lines().join("\n")).not.toContain("PRIVATE");
    } finally { streams.restore(); }
  });

  it.each(events)("retains bounded audit metadata for %s, dropping arbitrary extra data", event => {
    const payload = line({ event, msg: canary, ruleId: "PA.task.example", ruleVersion: 2, sourceId: "PA.gov", jobId: "a1b2", durationMs: 100,
      contentHash: hash, evidenceHash: hash, promptHash: hash, inputHash: hash, schemaVersion: 1, effort: "low",
      inputTokens: 0, outputTokens: 8192, reservedCostMicros: 97920, actualCostMicros: 82000,
      requestedModel: "anthropic/claude-sonnet-5.5", returnedModel: "anthropic/claude-sonnet-5.5", provider: "anthropic", requestId: "req_test123",
      ...{ prompt: canary, sourceText: canary, response: canary, thinking: canary, failure: { message: canary } },
    });
    expect(payload).toMatchObject({ event, ruleId: "PA.task.example", ruleVersion: 2, sourceId: "PA.gov", jobId: "a1b2", durationMs: 100,
      contentHash: hash, evidenceHash: hash, promptHash: hash, inputHash: hash, schemaVersion: 1, effort: "low",
      inputTokens: 0, outputTokens: 8192, reservedCostMicros: 97920, actualCostMicros: 82000,
      requestedModel: "anthropic/claude-sonnet-5.5", returnedModel: "anthropic/claude-sonnet-5.5", provider: "anthropic", requestId: "req_test123" });
    expect(JSON.stringify(payload)).not.toContain("PRIVATE");
  });

  it.each(["claude-sonnet-5-5", "claude-opus-5-5", "anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5"])("retains only the approved model ID %s", model => {
    expect(line({ event: "rules.ai_checked", msg: "", requestedModel: model, returnedModel: model, effort: "medium" })).toMatchObject({ requestedModel: model, returnedModel: model, effort: "medium" });
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null])("omits invalid numeric audit values %s", value => {
    const fields = Object.fromEntries(["inputTokens", "outputTokens", "reservedCostMicros", "actualCostMicros", "schemaVersion"].map(key => [key, value]));
    const payload = line({ event: "rules.ai_checked", msg: "", ...fields });
    for (const key of Object.keys(fields)) expect(payload).not.toHaveProperty(key);
  });

  it("rejects untrusted hash/model/provider/request IDs without weakening existing fields", () => {
    const payload = line({ event: "rules.ai_failed", msg: canary,
      contentHash: canary, evidenceHash: canary, promptHash: hash + "\n", inputHash: hash.toUpperCase(),
      requestedModel: "anthropic/claude-opus-5.5\n", returnedModel: "claude-unapproved", provider: canary,
      requestId: "req_secret@example.invalid", effort: "high" as "low", code: canary,
    });
    expect(payload).toEqual({ event: "rules.ai_failed", level: "info", msg: "rules AI failed", code: "unknown" });
    expect(line({ event: "rules.ingested", msg: "", costMicros: 25, contentHash: hash, inputTokens: 2 })).toMatchObject({ event: "rules.ingested", costMicros: 25, contentHash: hash, inputTokens: 2 });
    expect(line({ event: "notification.accepted", msg: "", evidenceHash: hash, reservedCostMicros: 1, requestId: "req_123", provider: "anthropic", effort: "low" })).toEqual({ event: "notification.accepted", level: "info", msg: "Notification accepted" });
  });

  it.each(aiCodes)("retains fixed AIError %s in log and error envelope without its message or metadata", async code => {
    const error = new AIError(code);
    error.message = canary;
    Object.assign(error, { response: canary, prompt: canary, metadata: { thinking: canary } });
    const payload = line({ event: "rules.ai_failed", level: "error", msg: canary, code, error });
    expect(payload).toMatchObject({ code, error: { nodes: [{ type: "AIError", code, message: `AIError: ${code}` }] } });
    const bytes: string[] = [];
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    await transport.send({ type: "event", event: buildErrorEvent(error) });
    expect(JSON.parse(bytes[0].trim().split("\n")[2]).exception.values[0]).toMatchObject({ type: "AIError", value: `AIError: ${code}` });
    expect(JSON.stringify(payload) + bytes[0]).not.toContain("PRIVATE");
  });

  it.each(reviewCodes)("retains the fixed review outcome %s", code => {
    expect(line({ event: "rules.status_changed", msg: "", code })).toMatchObject({ code });
  });
});
