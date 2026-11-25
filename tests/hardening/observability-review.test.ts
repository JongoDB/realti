import { captureLogStreams } from "../helpers/log-streams";
import { describe, expect, it, vi } from "vitest";
import { buildErrorEvent, createErrorTransport } from "../../lib/observability/sentry";

const dsn = `https://${"a".repeat(32)}@o0.ingest.sentry.io/1`;
describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 C1: final envelopes explicitly forbid Relay IP inference with a named, versioned SDK", async () => {
    const bodies: string[] = [];
    const transport = createErrorTransport(dsn, async (_url, init) => { bodies.push(String(init?.body)); return new Response(); });
    const event = buildErrorEvent(new Error("PRIVATE_CONTENT"));
    Object.assign(event!, { sdk: { name: "PRIVATE_SDK", version: "PRIVATE_VERSION", settings: { infer_ip: "always" }, integrations: ["PRIVATE_INTEGRATION"] } });
    await transport.send({ type: "event", event });
    expect(bodies).toHaveLength(1);
    const sent = JSON.parse(bodies[0].trim().split("\n")[2]);
    expect(sent.sdk).toEqual({ name: "realti.observability", version: "unversioned", settings: { infer_ip: "never" } });
    expect(bodies[0]).not.toMatch(/PRIVATE_(CONTENT|SDK|VERSION|INTEGRATION)/);
    expect(sent).not.toHaveProperty("user");
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 I1: Better Auth generated IDs and state-rule receipts retain main's diagnostic fields", async () => {
    const { generateId } = await import("@better-auth/core/utils/id");
    const { logEvent } = await import("../../lib/log");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const userId = generateId();
      expect(userId).toMatch(/^[A-Za-z0-9]{32}$/);
      logEvent({ event: "rules.ingested", msg: "", userId, ruleId: "wa.inspection.v1", sourceId: "wa-official", jobId: "job-1", contentHash: "a".repeat(64) });
      expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ userId, ruleId: "wa.inspection.v1", sourceId: "wa-official", jobId: "job-1", contentHash: "a".repeat(64) });
    } finally { output.mockRestore(); }
  });

  it.each(["sent", "acknowledged", "withdrawn", "provider_unavailable", "40P01", "40001", "57014", "23503"])("RLT-106 I1: fixed diagnostic code %s survives app logging", async code => {
    const { logEvent } = await import("../../lib/log");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try { logEvent({ event: "home.remove_failed", msg: "", code }); expect(JSON.parse(output.mock.calls[0][0]).code).toBe(code); }
    finally { output.mockRestore(); }
  });

  it("RLT-106: a 64K adversarial stack line is discarded before regex work while valid frames survive", async () => {
    const { serializeError } = await import("../../lib/observability/serialize");
    const validFrame = "    at run (.next/server/chunks/abc123.js:12:3)";
    const error = new Error("PRIVATE");
    error.stack = `Error\n${validFrame}\n${"@".repeat(63900)}!`;
    const originalExec = RegExp.prototype.exec;
    let oversizedCalls = 0, validFrameCalls = 0;
    let graph: ReturnType<typeof serializeError> = null;
    const exec = vi.spyOn(RegExp.prototype, "exec");
    try {
      exec.mockImplementation(function (this: RegExp, input: string) {
        // A missing/moved parser guard must fail the counter below without ever
        // running native regex matching on the adversarial input.
        if (input.length > 1024) { oversizedCalls++; return null; }
        if (input === validFrame) validFrameCalls++;
        return originalExec.call(this, input);
      });
      graph = serializeError(error);
    } finally { exec.mockRestore(); }
    expect(RegExp.prototype.exec).toBe(originalExec);
    expect(oversizedCalls).toBe(0);
    expect(validFrameCalls).toBe(1);
    expect(graph?.nodes[0].stack).toEqual([{ filename: ".next/server/chunks/abc123.js", lineno: 12, colno: 3 }]);
  });

  it("RLT-106: the production console keeps scrubbed warnings and errors on stderr", async () => {
    const { installProductionConsole } = await import("../../lib/observability/console");
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const warn = console.warn, error = console.error;
    try {
      installProductionConsole();
      console.warn("PRIVATE_WARNING", new TypeError("PRIVATE_CAUSE"));
      console.error("PRIVATE_ERROR", new Error("PRIVATE_CAUSE"));
      expect(stdout).not.toHaveBeenCalled();
      expect(stderr).toHaveBeenCalledTimes(2);
      for (const [line] of stderr.mock.calls) {
        expect(String(line)).not.toContain("PRIVATE");
        expect(JSON.parse(String(line)).error.nodes).toHaveLength(1);
      }
    } finally {
      console.warn = warn; console.error = error;
      delete (console as unknown as Record<symbol, unknown>)[Symbol.for("realti.private-console")];
      stdout.mockRestore(); stderr.mockRestore(); vi.unstubAllEnvs();
    }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 I1: every audited main caller retains its fixed, non-private diagnostic message", async () => {
    const { legacyMessages } = await import("./observability-diagnostic-fixtures");
    const { logEvent } = await import("../../lib/log");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const [event, msg] of legacyMessages) {
        logEvent({ event, msg });
        expect(JSON.parse(output.mock.calls.at(-1)![0]).msg, event).toBe(msg);
      }
    } finally { output.mockRestore(); }
  });
  it("RLT-106 I1: all controlled ingestion failure codes survive final app logs and exception labels", async () => {
    const { ingestionCodes } = await import("./observability-diagnostic-fixtures");
    const { logEvent } = await import("../../lib/log");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const code of ingestionCodes) {
        const error = Object.assign(new Error("PRIVATE_PROVIDER_RESPONSE"), { code });
        logEvent({ event: "rules.ingestion_failed", msg: "", code, error });
        expect(JSON.parse(output.mock.calls.at(-1)![0]).code).toBe(code);
        const bytes: string[] = [];
        const transport = createErrorTransport(dsn, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
        await transport.send({ type: "event", event: buildErrorEvent(error) });
        expect(bytes[0]).toContain(`Error: ${code}`);
        expect(bytes[0]).not.toContain("PRIVATE_PROVIDER_RESPONSE");
      }
    } finally { output.mockRestore(); }
  });
  it("RLT-106 I1: Better Auth fixed diagnostic survives while arguments remain private", async () => {
    const { authLogger } = await import("../../lib/observability/console");
    const streams = captureLogStreams();
    const output = streams.stderr;
    try {
      authLogger.log("error", "Failed to verify authentication", "PRIVATE_ARGUMENT", new TypeError("PRIVATE_EXCEPTION"));
      expect(JSON.parse(String(output.mock.calls[0][0])).msg).toBe("Failed to verify authentication");
      expect(streams.lines().join("\n")).not.toContain("PRIVATE");
    } finally { streams.restore(); }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 I1: existing bounded plan and notification identifier formats stay compatible", async () => {
    const { logEvent } = await import("../../lib/log");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const id = "a".repeat(36);
      logEvent({ event: "plan.facts_saved", msg: "", planId: id, stepId: id, mutationId: id, dealId: id });
      logEvent({ event: "notification.claim", msg: "", runId: id, deliveryId: id });
      expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ planId: id, stepId: id, mutationId: id, dealId: id });
      expect(JSON.parse(output.mock.calls[1][0])).toMatchObject({ runId: id, deliveryId: id });
    } finally { output.mockRestore(); }
  });
});
