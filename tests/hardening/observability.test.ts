import { beforeEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "../../lib/log";

beforeEach(() => {
  const state = (globalThis as unknown as Record<symbol, { sink?: unknown; seen: WeakSet<object>; digests: Set<string>; queue?: unknown[] }>)[Symbol.for("realti.private-error-capture")];
  if (state) { state.sink = undefined; state.seen = new WeakSet(); state.digests.clear(); state.queue = undefined; }
});

const canaries = ["household-secret@example.com", "PRIVATE_NOTE_CANARY", "PRIVATE_DOCUMENT_CANARY", "INVITE_TOKEN_CANARY", "URL_QUERY_CANARY", "STACK_FILENAME_CANARY"];
function privateError() {
  const cause = new TypeError(canaries.join(" "));
  cause.stack = `TypeError: ${canaries[0]}\n    at privateFunction (/Users/STACK_FILENAME_CANARY/app/private.ts:4:2)\n    at source (.next/server/chunks/abc123.js:10:3)`;
  const error = new AggregateError([cause, new RangeError(canaries[2])], canaries[1], { cause });
  Object.assign(error, { detail: canaries[2], hint: canaries[0], token: canaries[3], url: `https://example.com/invite/${canaries[3]}?q=${canaries[4]}` });
  return error;
}

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: nested private canaries are absent from production app logs and error envelopes while cause nodes remain", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const error = privateError();
      logEvent({ event: "email.failed", level: "error", msg: canaries.join(" "), error, email: canaries[0], code: canaries[2], route: `/invite/${canaries[3]}?q=${canaries[4]}` } as Parameters<typeof logEvent>[0]);
      const logged = output.mock.calls.map(args => args.join(" ")).join("\n");
      for (const canary of canaries) expect(logged).not.toContain(canary);
      expect(JSON.parse(logged).error.nodes).toHaveLength(3);
      const { createErrorTransport, beforeSend } = await import("../../lib/observability/sentry");
      const { serializeEnvelope } = await import("@sentry/core");
      const bytes: string[] = [];
      const transport = createErrorTransport(() => ({ send: async envelope => { bytes.push(String(serializeEnvelope(envelope))); return { statusCode: 200 }; }, flush: async () => true }))({ url: "https://o0.ingest.sentry.io/api/1/envelope/", recordDroppedEvent: () => {} });
      const event = beforeSend({ event_id: "a".repeat(32), message: canaries[0], contexts: { private: { note: canaries[1] } }, breadcrumbs: [{ message: canaries[2] }], request: { url: `https://example.com/invite/${canaries[3]}?q=${canaries[4]}` } }, { originalException: error });
      expect(event?.exception?.values).toHaveLength(3);
      await transport.send([{ event_id: event!.event_id!, sent_at: new Date().toISOString() }, [[{ type: "event" }, event!]]]);
      expect(bytes).toHaveLength(1);
      for (const canary of canaries) expect(bytes[0]).not.toContain(canary);
      expect(bytes[0]).toContain("TypeError");
      expect(bytes[0]).toContain(".next/server/chunks/abc123.js");
    } finally { output.mockRestore(); }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: browser and development console diagnostics retain their identity", async () => {
    const { installProductionConsole } = await import("../../lib/observability/console");
    const warn = console.warn, error = console.error;
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("NEXT_RUNTIME", "nodejs");
    installProductionConsole();
    expect(console.warn).toBe(warn); expect(console.error).toBe(error);
    vi.stubEnv("NODE_ENV", "production"); vi.stubGlobal("window", {});
    installProductionConsole();
    expect(console.warn).toBe(warn); expect(console.error).toBe(error);
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it("RLT-28: no DSN means no SDK initialization or network transport", async () => {
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    let loads = 0;
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network forbidden"));
    try {
      await initializeMonitoring(undefined, async () => { loads++; throw new Error("SDK must not load"); });
      await initializeMonitoring("  ", async () => { loads++; throw new Error("SDK must not load"); });
      expect(loads).toBe(0); expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("RLT-28: malformed DSNs fail by name without their value and official ingest hosts pass", async () => {
    const { parseEnv } = await import("../../lib/env-schema");
    const base = { DATABASE_URL: "postgresql://fixture:fixture@localhost:1/test", AUTH_SECRET: "fixture", BETTER_AUTH_URL: "http://localhost:3338" };
    for (const dsn of ["https://PRIVATE_DSN_CANARY@evil.example/1", "https://key:PRIVATE_DSN_CANARY@o0.ingest.sentry.io/1", "https://key@o0.ingest.sentry.io/1?PRIVATE_DSN_CANARY", "http://key@o0.ingest.sentry.io/1", "https://key@o0.ingest.sentry.io:123/1", "https://key@ingest.sentry.io/1", "https://key@o0.ingest.sentry.io/path/1"]) {
      try { parseEnv({ ...base, NEXT_PUBLIC_SENTRY_DSN: dsn }); expect.fail("must reject DSN"); }
      catch (error) { expect(String(error)).toContain("NEXT_PUBLIC_SENTRY_DSN"); expect(String(error)).not.toContain("PRIVATE_DSN_CANARY"); }
    }
    for (const host of ["o0.ingest.sentry.io", "o0.ingest.us.sentry.io", "o0.ingest.de.sentry.io"]) expect(parseEnv({ ...base, NEXT_PUBLIC_SENTRY_DSN: `https://${"a".repeat(32)}@${host}/1` }).NEXT_PUBLIC_SENTRY_DSN).toContain(host);
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: raw production console arguments and Better Auth diagnostics use the private serializer", async () => {
    const { installProductionConsole, authLogger } = await import("../../lib/observability/console");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = console.warn, error = console.error;
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("NEXT_RUNTIME", "nodejs");
    try {
      installProductionConsole();
      console.warn(canaries.join(" "), { email: canaries[0] }, privateError());
      console.error("%o", privateError(), new Error(canaries[2]), `https://example.com/invite/${canaries[3]}`);
      authLogger.log("error", canaries.join(" "), { private: canaries }, privateError());
      expect(output.mock.calls).toHaveLength(3);
      for (const [line] of output.mock.calls) {
        for (const canary of canaries) expect(line).not.toContain(canary);
        expect(JSON.parse(line).error.nodes.length).toBeGreaterThanOrEqual(3);
      }
    } finally {
      console.warn = warn; console.error = error;
      delete (console as unknown as Record<symbol, unknown>)[Symbol.for("realti.private-console")];
      output.mockRestore(); vi.unstubAllEnvs();
    }
  });

  it("RLT-106: cycles, eight levels and thirty-two aggregate nodes bound retained cause graphs", async () => {
    const { serializeError } = await import("../../lib/observability/serialize");
    const cycle = new Error(canaries[0]); cycle.cause = cycle;
    expect(serializeError(cycle)?.nodes[0].cause).toBe(0);
    let deep = new Error(canaries[0]);
    for (let i = 0; i < 20; i++) deep = new Error(canaries[1], { cause: deep });
    expect(serializeError(deep)).toMatchObject({ truncated: true });
    expect(serializeError(deep)?.nodes).toHaveLength(8);
    const wide = serializeError(new AggregateError(Array.from({ length: 50 }, () => new Error(canaries[2]))));
    expect(wide?.nodes).toHaveLength(32); expect(wide?.truncated).toBe(true);
  });

  it("RLT-106: transport refuses every non-error envelope and scrubbing failures", async () => {
    const { beforeSend, createErrorTransport } = await import("../../lib/observability/sentry");
    let sends = 0;
    const transport = createErrorTransport(() => ({ send: async () => { sends++; return {}; }, flush: async () => true }))({ url: "https://o0.ingest.sentry.io/api/1/envelope/", recordDroppedEvent: () => {} });
    for (const type of ["attachment", "session", "sessions", "transaction", "profile", "profile_chunk", "replay_event", "replay_recording", "feedback", "user_report", "log", "metric", "client_report", "span"]) {
      await transport.send([{}, [[{ type }, { private: canaries }]]] as unknown as import("@sentry/core").Envelope);
    }
    const poison = new Error(canaries[0]); Object.defineProperty(poison, "cause", { get() { throw new Error(canaries[1]); } });
    expect(beforeSend({ event_id: "b".repeat(32) }, { originalException: poison })).toBeNull();
    expect(beforeSend({ event_id: "b".repeat(32), type: "transaction" }, { originalException: privateError() })).toBeNull();
    expect(sends).toBe(0);
  });

  it("RLT-106: server render, action and caught operational failures reach real SDK envelopes once per digest", async () => {
    const sdk = await import("@sentry/nextjs");
    const { serializeEnvelope } = await import("@sentry/core");
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    const { onRequestError } = await import("../../instrumentation");
    const { captureError } = await import("../../lib/observability/capture");
    const bytes: string[] = [];
    await initializeMonitoring(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async () => ({
      init: options => sdk.init({ ...options, skipOpenTelemetrySetup: true, registerEsmLoaderHooks: false }),
      captureEvent: sdk.captureEvent,
      transport: () => ({ send: async envelope => { bytes.push(String(serializeEnvelope(envelope))); return { statusCode: 200 }; }, flush: async () => true }),
    }));
    for (const routeType of ["render", "action", "route"] as const) {
      const error = Object.assign(privateError(), { digest: `106-${routeType}` });
      await onRequestError(error, { path: `/invite/${canaries[3]}`, method: "POST", headers: { cookie: canaries[0] } }, { routerKind: "App Router", routePath: "/s/[searchId]/homes/[homeId]", routeType, renderSource: "react-server-components", revalidateReason: undefined });
      captureError(error);
      captureError(Object.assign(new Error(canaries[0]), { digest: error.digest }), { boundary: true });
    }
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try { logEvent({ event: "email.failed", msg: canaries[0], error: privateError() }); }
    finally { output.mockRestore(); }
    await sdk.flush(2000);
    expect(bytes).toHaveLength(4);
    for (const value of bytes) {
      for (const canary of canaries) expect(value).not.toContain(canary);
      expect(value).toContain("TypeError");
      expect(value).not.toMatch(/sdk|request|breadcrumbs|user|headers|contexts|extra|trace_id/);
    }
    await sdk.close(2000);
  });

  it("RLT-106: failures before browser SDK loading completes are retained", async () => {
    const { enableCaptureQueue, setErrorSink, captureError } = await import("../../lib/observability/capture");
    enableCaptureQueue();
    captureError(privateError());
    const captured: unknown[] = [];
    setErrorSink(error => captured.push(error));
    expect(captured).toHaveLength(1);
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: metered mail failures retain their original operational cause", async () => {
    const { safeMailFailure } = await import("../../lib/email/failure");
    const original = privateError();
    expect(safeMailFailure(original).cause).toBe(original);
  });

  it("RLT-106: arbitrary content cannot pass through identifier fields", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      logEvent({ event: "rules.ingestion_failed", msg: canaries[1], sourceId: canaries[1], jobId: canaries[2], ruleId: canaries[3], userId: canaries[0] });
      for (const canary of canaries) expect(output.mock.calls[0][0]).not.toContain(canary);
    } finally { output.mockRestore(); }
  });
});
