import { describe, expect, it, vi } from "vitest";
import { APIError } from "better-auth/api";
import { logEvent } from "../../lib/log";
import { authLogger } from "../../lib/observability/console";
import { buildErrorEvent, createErrorTransport } from "../../lib/observability/sentry";
import { IngestionError } from "../../lib/state-rules/source-types";

// Fixed ingestion/auth/Census codes and the merged data-rights inventory outcome.
const diagnosticCodes = ["inventory", "origin_denied", "invalid_callback", "body_size", "http_429", "json", "redirect"] as const;

describe("docs/specs/ci-hardening.md · RLT-106 / RLT-153 error capture follow-ups", () => {
  it("writes info to stdout and application/Better Auth warnings and errors to stderr", () => {
    const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      logEvent({ event: "home.updated", msg: "" });
      logEvent({ event: "email.failed", msg: "", level: "warn" });
      logEvent({ event: "email.failed", msg: "", level: "error" });
      authLogger.log("warn", "PRIVATE_AUTH_MESSAGE");
      authLogger.log("error", "Failed to verify authentication", new Error("PRIVATE_CAUSE"));
      // Notification severity is derived from its event, overriding the caller.
      logEvent({ event: "notification.failed", msg: "", level: "info" });
      logEvent({ event: "notification.accepted", msg: "", level: "error" });
      expect(stdout.mock.calls.map(([line]) => JSON.parse(line).level)).toEqual(["info", "info"]);
      expect(stderr.mock.calls.map(([line]) => JSON.parse(String(line)).level)).toEqual(["warn", "error", "warn", "error", "warn"]);
      expect(stderr.mock.calls.map(([line]) => JSON.parse(String(line)).event)).toEqual(["email.failed", "email.failed", "auth.failed", "auth.failed", "notification.failed"]);
      expect(JSON.stringify([...stdout.mock.calls, ...stderr.mock.calls])).not.toContain("PRIVATE");
    } finally { stdout.mockRestore(); stderr.mockRestore(); }
  });

  it.each(diagnosticCodes)("retains the fixed %s code in app logs, cause nodes and final error envelopes", async code => {
    const error = code === "origin_denied" ? new IngestionError(code) : code === "invalid_callback" ? new APIError("BAD_REQUEST", { message: "PRIVATE_PROVIDER_CONTENT", code }) : Object.assign(new Error("PRIVATE_PROVIDER_CONTENT"), { code });
    const type = code === "invalid_callback" ? "APIError" : "Error";
    const lines: string[] = [];
    logEvent({ event: code === "inventory" ? "data_rights.failed" : "rules.ingestion_failed", level: "error", msg: "", code, error }, line => lines.push(line));
    expect(JSON.parse(lines[0])).toMatchObject({ code, error: { nodes: [{ code, message: `${type}: ${code}` }] } });
    const bytes: string[] = [];
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    await transport.send({ type: "event", event: buildErrorEvent(error) });
    const report = JSON.parse(bytes[0].trim().split("\n")[2]);
    expect(report.exception.values[0].value).toBe(`${type}: ${code}`);
    expect(lines[0] + bytes[0]).not.toContain("PRIVATE_PROVIDER_CONTENT");
  });

  it.each([
    { label: "unknown APIError body code", error: new APIError("BAD_REQUEST", { code: "PRIVATE_PROVIDER_CODE", message: "PRIVATE_CONTENT" }), type: "APIError", code: "unknown" },
    { label: "ordinary exception body", error: Object.assign(new Error("PRIVATE_CONTENT"), { body: { code: "invalid_callback" } }), type: "Error", code: "unknown" },
    { label: "own code before APIError body code", error: Object.assign(new APIError("BAD_REQUEST", { code: "invalid_callback", message: "PRIVATE_CONTENT" }), { code: "ECONNRESET" }), type: "APIError", code: "ECONNRESET" },
  ])("keeps code allowlisting and precedence for $label", async ({ error, type, code }) => {
    const lines: string[] = [];
    logEvent({ event: "auth.failed", level: "error", msg: "", error }, line => lines.push(line));
    expect(JSON.parse(lines[0]).error.nodes[0]).toMatchObject({ type, code, message: `${type}: ${code}` });
    const bytes: string[] = [];
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    await transport.send({ type: "event", event: buildErrorEvent(error) });
    expect(JSON.parse(bytes[0].trim().split("\n")[2]).exception.values[0].value).toBe(`${type}: ${code}`);
    expect(lines[0] + bytes[0]).not.toContain("PRIVATE");
  });

});
