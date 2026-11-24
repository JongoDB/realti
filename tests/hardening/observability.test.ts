import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "../../lib/log";

function resetCapture() {
  const state = (globalThis as unknown as Record<symbol, { sink?: unknown; seen: WeakSet<object>; requests: WeakMap<object, unknown> }>)[Symbol.for("realti.private-error-capture")];
  if (state) { state.sink = undefined; state.seen = new WeakSet(); state.requests = new WeakMap();  }
}
beforeEach(resetCapture);
afterEach(resetCapture);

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
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const error = privateError();
      logEvent({ event: "email.failed", level: "error", msg: canaries.join(" "), error, email: canaries[0], code: canaries[2], route: `/invite/${canaries[3]}?q=${canaries[4]}` } as Parameters<typeof logEvent>[0]);
      const logged = output.mock.calls.map(args => args.join(" ")).join("\n");
      for (const canary of canaries) expect(logged).not.toContain(canary);
      expect(JSON.parse(logged).error.nodes).toHaveLength(3);
      const { createErrorTransport, buildErrorEvent } = await import("../../lib/observability/sentry");
      const bytes: string[] = [];
      const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(null, { status: 200 }); });
      const event = buildErrorEvent(error, { route: `/invite/${canaries[3]}?q=${canaries[4]}`, message: canaries[0], contexts: { private: { note: canaries[1] } }, breadcrumbs: [{ message: canaries[2] }], request: { url: `https://example.com/invite/${canaries[3]}?q=${canaries[4]}` } } as Parameters<typeof buildErrorEvent>[1]);
      expect(event?.exception?.values).toHaveLength(3);
      await transport.send({ type: "event", event });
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

  it("RLT-28: no DSN means no initialization or network transport", async () => {
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    const { captureError } = await import("../../lib/observability/capture");
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network forbidden"));
    try {
      expect(initializeMonitoring(undefined)).toBeUndefined();
      expect(initializeMonitoring("  ")).toBeUndefined();
      await captureError(privateError());
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("RLT-28: malformed DSNs fail by name without their value and official ingest hosts pass", async () => {
    const { parseEnv } = await import("../../lib/env-schema");
    const base = { DATABASE_URL: "postgresql://fixture:fixture@localhost:1/test", AUTH_SECRET: "fixture", BETTER_AUTH_URL: "http://localhost:3338" };
    for (const dsn of ["https://PRIVATE_DSN_CANARY@evil.example/1", "https://key:PRIVATE_DSN_CANARY@o0.ingest.sentry.io/1", "https://key@o0.ingest.sentry.io/1?PRIVATE_DSN_CANARY", "http://key@o0.ingest.sentry.io/1", "https://key@o0.ingest.sentry.io:123/1", "https://key@ingest.sentry.io/1", "https://key@o0.ingest.sentry.io/path/1", `http://${"a".repeat(32)}@127.0.0.1:55106/1`]) {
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
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("NEXT_RUNTIME", "nodejs");
    try {
      installProductionConsole();
      console.warn(canaries.join(" "), { email: canaries[0] }, privateError());
      console.error("%o", privateError(), new Error(canaries[2]), `https://example.com/invite/${canaries[3]}`);
      authLogger.log("error", canaries.join(" "), { private: canaries }, privateError());
      expect(output.mock.calls).toHaveLength(0);
      expect(stderr.mock.calls).toHaveLength(3);
      for (const [value] of [...output.mock.calls, ...stderr.mock.calls]) {
        const line = String(value);
        for (const canary of canaries) expect(line).not.toContain(canary);
        expect(JSON.parse(line).error.nodes.length).toBeGreaterThanOrEqual(3);
      }
    } finally {
      console.warn = warn; console.error = error;
      delete (console as unknown as Record<symbol, unknown>)[Symbol.for("realti.private-console")];
      output.mockRestore(); stderr.mockRestore(); vi.unstubAllEnvs();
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
    const { buildErrorEvent, createErrorTransport } = await import("../../lib/observability/sentry");
    let sends = 0;
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async () => { sends++; return new Response(); });
    for (const type of ["attachment", "session", "sessions", "transaction", "profile", "profile_chunk", "replay_event", "replay_recording", "feedback", "user_report", "log", "metric", "client_report", "span"]) {
      await transport.send({ type, event: buildErrorEvent(privateError()), private: canaries });
    }
    await transport.send({ type: "event", event: { message: canaries[0] } });
    const poison = new Error(canaries[0]); Object.defineProperty(poison, "cause", { get() { throw new Error(canaries[1]); } });
    expect(buildErrorEvent(poison)).toBeNull();
    expect(sends).toBe(0);
  });

  it("RLT-106: server render, action and caught operational failures reach final envelopes once per digest", async () => {
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    const { onRequestError } = await import("../../instrumentation");
    const { captureError } = await import("../../lib/observability/capture");
    const bytes: string[] = [];
    const transport = initializeMonitoring(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    for (const routeType of ["render", "action", "route"] as const) {
      const error = Object.assign(privateError(), { digest: `106-${routeType}` });
      await onRequestError(error, { path: `/invite/${canaries[3]}`, method: "POST", headers: { cookie: canaries[0] } }, { routerKind: "App Router", routePath: "/s/[searchId]/homes/[homeId]", routeType, renderSource: "react-server-components", revalidateReason: undefined });
      captureError(error);
      captureError(Object.assign(new Error(canaries[0]), { digest: error.digest }), { boundary: true });
    }
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try { logEvent({ event: "email.failed", msg: canaries[0], error: privateError() }); }
    finally { output.mockRestore(); }
    await transport!.flush();
    expect(bytes).toHaveLength(4);
    for (const value of bytes) {
      for (const canary of canaries) expect(value).not.toContain(canary);
      expect(value).toContain("TypeError");
      expect(value).not.toMatch(/request|breadcrumbs|user|headers|contexts|extra|trace_id/);
    }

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
      logEvent({ event: "rules.ingestion_failed", msg: canaries[1], sourceId: `https://private/${canaries[1]}`, jobId: `private ${canaries[2]}`, ruleId: `private/${canaries[3]}`, userId: canaries[0] });
      for (const canary of canaries) expect(output.mock.calls[0][0]).not.toContain(canary);
    } finally { output.mockRestore(); }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: first-party transport authenticates by header, strips mutated fields and links exceptions", async () => {
    const { createErrorTransport, buildErrorEvent } = await import("../../lib/observability/sentry");
    const requests: { url: string; init: RequestInit }[] = [];
    const dsn = `https://${"a".repeat(32)}@o0.ingest.de.sentry.io/42`;
    const transport = createErrorTransport(dsn, async (url, init) => { requests.push({ url: String(url), init: init! }); return new Response(null, { status: 429 }); });
    const event = buildErrorEvent(privateError(), { route: `/s/id/homes/other?q=${canaries[0]}` });
    Object.assign(event!, { user: { email: canaries[0] }, breadcrumbs: [{ message: canaries[1] }], extra: { note: canaries[2] } });
    await transport.send({ type: "event", event });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://o0.ingest.de.sentry.io/api/42/envelope/");
    expect(requests[0].init).toMatchObject({ method: "POST", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
    expect(new Headers(requests[0].init.headers).get("X-Sentry-Auth")).toBe(`Sentry sentry_version=7,sentry_key=${"a".repeat(32)}`);
    const [header, item, report] = String(requests[0].init.body).trim().split("\n").map(line => JSON.parse(line));
    expect(header).toMatchObject({ event_id: event!.event_id, dsn });
    expect(item).toEqual({ type: "event" });
    expect(Object.keys(report).sort()).toEqual(["environment", "event_id", "exception", "level", "platform", "release", "sdk", "timestamp", "transaction"]);
    expect(report.transaction).toBe("/s/[searchId]/homes/[homeId]");
    const root = report.exception.values.find((node: { mechanism: { exception_id: number } }) => node.mechanism.exception_id === 0);
    expect(root.mechanism).toMatchObject({ is_exception_group: true });
    expect(report.exception.values.filter((node: { mechanism: { parent_id?: number } }) => node.mechanism.parent_id === 0)).toHaveLength(2);
    for (const canary of canaries) expect(String(requests[0].init.body)).not.toContain(canary);
  });

  it("RLT-106: timeout and thrown transport failures drop reports without escaping into commands", async () => {
    const { createErrorTransport, buildErrorEvent } = await import("../../lib/observability/sentry");
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async () => { throw new Error(canaries[0]); });
    await expect(transport.send({ type: "event", event: buildErrorEvent(privateError()) })).resolves.toBeUndefined();
    const hanging = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, () => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const sent = hanging.send({ type: "event", event: buildErrorEvent(privateError()) });
      await vi.advanceTimersByTimeAsync(2000);
      await expect(sent).resolves.toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it("RLT-106: V8, SpiderMonkey and JavaScriptCore stacks retain only bundled locations and correct columns", async () => {
    const { serializeError } = await import("../../lib/observability/serialize");
    const error = new Error(canaries[0]);
    error.stack = `Error: ${canaries[0]}\n    at f (/Users/${canaries[5]}/app/.next/server/chunks/ssr/[root-of-the-server]__ab12cd34._.js:10:3)\nf@https://example.com/_next/static/chunks/abcdef1234567890.js:20:4\nhttps://example.com/_next/static/chunks/abcdef1234567890.js:30:5\n    at f (https://example.com/_next/static/chunks/${canaries[5]}.js:40:6)\n    at f (https://example.com/_next/static/chunks/abcdef1234567890.js?token=${canaries[3]}:50:7)`;
    const graph = serializeError(error);
    expect(graph?.nodes[0].stack).toEqual([
      { filename: ".next/server/chunks/ssr/[root-of-the-server]__ab12cd34._.js", lineno: 10, colno: 3 },
      { filename: "_next/static/chunks/abcdef1234567890.js", lineno: 20, colno: 4 },
      { filename: "_next/static/chunks/abcdef1234567890.js", lineno: 30, colno: 5 },
      { filename: "_next/static/chunks/abcdef1234567890.js", lineno: 50, colno: 7 },
    ]);
    for (const canary of canaries) expect(JSON.stringify(graph)).not.toContain(canary);
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: caught blob failures keep causes, correlate log and report, and finish sending before returning", async () => {
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    const { bestEffortDelete } = await import("../../lib/photos/complete");
    const { createMemoryBlobStore, setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    const bytes: string[] = [];
    let finish!: () => void;
    initializeMonitoring(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { await new Promise<void>(resolve => { finish = resolve; }); bytes.push(String(init?.body)); return new Response(); });
    setBlobStoreForTests({ ...createMemoryBlobStore(), async delete() { throw privateError(); } });
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      let returned = false;
      const operation = bestEffortDelete("PRIVATE_DOCUMENT_CANARY").then(() => { returned = true; });
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      expect(returned).toBe(false);
      finish(); await operation;
      expect(bytes).toHaveLength(1);
      const logged = JSON.parse(String(output.mock.calls[0][0]));
      const report = JSON.parse(bytes[0].trim().split("\n")[2]);
      expect(logged.correlationId).toBe(report.event_id);
      expect(logged.release).toBe(report.release);
      expect(logged.error.nodes).toHaveLength(3);
    } finally { output.mockRestore(); setBlobStoreForTests(null); }
  });

  it("RLT-106: primitive throws use a fixed diagnostic without copying their value", async () => {
    const { buildErrorEvent } = await import("../../lib/observability/sentry");
    const event = buildErrorEvent(canaries.join(" "));
    expect(event?.exception.values).toHaveLength(1);
    expect(event?.exception.values[0]).toMatchObject({ type: "Error", value: "Error: unknown" });
    for (const canary of canaries) expect(JSON.stringify(event)).not.toContain(canary);
  });

  it("RLT-106: build-time console diagnostics are never patched", async () => {
    const { installProductionConsole } = await import("../../lib/observability/console");
    const warn = console.warn, error = console.error;
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("NEXT_RUNTIME", "nodejs"); vi.stubEnv("NEXT_PHASE", "phase-production-build");
    try { installProductionConsole(); expect(console.warn).toBe(warn); expect(console.error).toBe(error); }
    finally { vi.unstubAllEnvs(); }
  });
});


describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: installed Next base64url bundle hashes retain actionable locations", async () => {
    const { serializeError } = await import("../../lib/observability/serialize");
    const error = new Error();
    error.stack = "Error: private\n    at f (/app/.next/server/chunks/ssr/[root-of-the-server]__13xyiyfliprn5._.js:8:2)\n    at f (http://localhost:3338/_next/static/chunks/03-x4d3qh0qfc.js:10:3)";
    expect(serializeError(error)?.nodes[0].stack).toHaveLength(2);
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: error-name and event-id getters cannot change validated fields before final envelope serialization", async () => {
    const { createErrorTransport, buildErrorEvent } = await import("../../lib/observability/sentry");
    const error = privateError();
    let reads = 0;
    Object.defineProperty(error, "name", { get: () => ++reads < 3 ? "AggregateError" : "PRIVATE_NAME_CANARY" });
    let idReads = 0;
    const details = { get correlationId() { return ++idReads < 3 ? "b".repeat(32) : "PRIVATE_ID_CANARY"; } };
    const bytes: string[] = [];
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    await transport.send({ type: "event", event: buildErrorEvent(error, details) });
    expect(bytes).toHaveLength(1);
    expect(bytes[0]).not.toContain("PRIVATE_NAME_CANARY");
    expect(bytes[0]).not.toContain("PRIVATE_ID_CANARY");
  });

  it("RLT-106: independent server requests retain repeated digests, while one request and its client boundary deduplicate", async () => {
    const { initializeMonitoring } = await import("../../lib/observability/sentry");
    const { onRequestError } = await import("../../instrumentation");
    const { captureError } = await import("../../lib/observability/capture");
    const bytes: string[] = [];
    const transport = initializeMonitoring(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    const context = { routerKind: "App Router" as const, routePath: "/login", routeType: "render" as const, renderSource: "react-server-components" as const, revalidateReason: undefined };
    const request = { path: "/login", method: "GET", headers: {} };
    const sameError = Object.assign(privateError(), { digest: "stable-next-digest" });
    await onRequestError(sameError, request, context);
    await onRequestError(Object.assign(privateError(), { digest: sameError.digest }), { ...request }, context);
    await onRequestError(Object.assign(privateError(), { digest: sameError.digest }), { ...request, headers: {} }, context);
    await onRequestError(sameError, { ...request, headers: {} }, context);
    await captureError(Object.assign(new Error("redacted"), { digest: sameError.digest }), { boundary: true });
    await transport!.flush();
    expect(bytes).toHaveLength(3);
  });

  it.each(["production", "preview"])("RLT-106: browser reports use the public %s environment without private VERCEL_ENV", async environment => {
    const { buildErrorEvent } = await import("../../lib/observability/sentry");
    vi.stubEnv("VERCEL_ENV", undefined); vi.stubEnv("REALTI_ENVIRONMENT", environment);
    try { expect(buildErrorEvent(privateError())?.environment).toBe(environment); }
    finally { vi.unstubAllEnvs(); }
  });

  it("RLT-106: Better Auth errors in its first argument preserve nested causes", async () => {
    const { createLogger } = await import("@better-auth/core/env");
    const { authLogger } = await import("../../lib/observability/console");
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const logger = createLogger(authLogger);
      // Better Auth itself passes Error here despite its public string typing.
      Reflect.apply(logger.error, logger, [privateError()]);
      const logged = JSON.parse(String(output.mock.calls[0][0]));
      expect(logged.error.nodes).toHaveLength(3);
      for (const canary of canaries) expect(output.mock.calls[0][0]).not.toContain(canary);
    } finally { output.mockRestore(); }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: app-log getters cannot replace validated event, level or reason fields", () => {
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let events = 0, levels = 0, reasons = 0;
    try {
      logEvent({ msg: "", get event() { return (++events < 3 ? "email.failed" : "PRIVATE_EVENT_CANARY") as "email.failed"; }, get level() { return (++levels < 3 ? "error" : "PRIVATE_LEVEL_CANARY") as "error"; }, get reason() { return ++reasons < 3 ? "transport" : "PRIVATE_REASON_CANARY"; } });
      expect(output.mock.calls).toHaveLength(1);
      expect(output.mock.calls[0][0]).not.toMatch(/PRIVATE_(EVENT|LEVEL|REASON)_CANARY/);
      expect(events).toBe(1); expect(levels).toBe(1); expect(reasons).toBe(1);
    } finally { output.mockRestore(); }
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it.each(["/app/sign-in", "/api/native/handoff", "/api/native/sign-in/email", "/api/native/sign-in/link-error"])("RLT-106: rebased native route %s drops all query contents", async route => {
    const { buildErrorEvent } = await import("../../lib/observability/sentry");
    const event = buildErrorEvent(privateError(), { route: `${route}?token=${canaries[3]}&email=${canaries[0]}` });
    expect(event?.transaction).toBe(route);
    for (const canary of canaries) expect(JSON.stringify(event)).not.toContain(canary);
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: object coercion cannot turn private app fields into an allowlisted event name", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const event = { toString() { return "email.failed"; }, startsWith() { return false; }, private: "PRIVATE_EVENT_OBJECT_CANARY" };
      logEvent({ event, msg: "" } as unknown as Parameters<typeof logEvent>[0]);
      expect(output).not.toHaveBeenCalled();
    } finally { output.mockRestore(); }
  });

  it("RLT-106: transport rejects DSN objects instead of serializing their arbitrary properties", async () => {
    const { createErrorTransport } = await import("../../lib/observability/sentry");
    const dsn = { toString() { return `https://${"a".repeat(32)}@o0.ingest.sentry.io/1`; }, private: "PRIVATE_DSN_OBJECT_CANARY" };
    expect(() => createErrorTransport(dsn as unknown as string, async () => new Response())).toThrow("NEXT_PUBLIC_SENTRY_DSN");
  });
});

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: coerced correlation objects cannot enter final envelope bytes", async () => {
    const { buildErrorEvent, createErrorTransport } = await import("../../lib/observability/sentry");
    const correlationId = { toString() { return "b".repeat(32); }, private: "PRIVATE_ID_OBJECT_CANARY" };
    const event = buildErrorEvent(privateError(), { correlationId } as unknown as Parameters<typeof buildErrorEvent>[1]);
    const bytes: string[] = [];
    const transport = createErrorTransport(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bytes.push(String(init?.body)); return new Response(); });
    await transport.send({ type: "event", event });
    expect(bytes).toHaveLength(1);
    expect(bytes[0]).not.toContain("PRIVATE_ID_OBJECT_CANARY");
    expect(typeof event?.event_id).toBe("string");
  });
});
