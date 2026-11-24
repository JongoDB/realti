import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeBrowserMonitoring } from "../../lib/observability/browser";
import { captureError } from "../../lib/observability/capture";
import { buildErrorEvent, createErrorTransport } from "../../lib/observability/sentry";
import { useErrorCapture as captureBoundary } from "../../lib/observability/use-error-capture";

vi.mock("react", () => ({ useEffect: (effect: () => void) => effect() }));
const dsn = `https://${"a".repeat(32)}@o0.ingest.sentry.io/1`;
let target: EventTarget & { location: { pathname: string } };
let bodies: string[];
let fakeFetch: ReturnType<typeof vi.fn<typeof fetch>>;
function dispatch(type: string, value: unknown, message?: string) {
  const event = new Event(type);
  Object.assign(event, type === "error" ? { error: value, message } : { reason: value });
  target.dispatchEvent(event);
}
function failure() { return new AggregateError([new TypeError("PRIVATE_NESTED")], "PRIVATE_ERROR", { cause: new RangeError("PRIVATE_CAUSE") }); }
beforeEach(() => {
  target = Object.assign(new EventTarget(), { location: { pathname: "/invite/PRIVATE_TOKEN" } });
  vi.stubGlobal("window", target);
  bodies = [];
  fakeFetch = vi.fn<typeof fetch>(async (_url, init) => { bodies.push(String(init?.body)); return new Response(); });
  vi.stubGlobal("fetch", fakeFetch);
  const state = (globalThis as unknown as Record<symbol, { sink?: unknown; seen: WeakSet<object> }>)[Symbol.for("realti.private-error-capture")];
  if (state) { state.sink = undefined; state.seen = new WeakSet(); }
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 I4: real window error, rejection and boundary hook send only scrubbed cause graphs", async () => {
    initializeBrowserMonitoring(dsn);
    const thrown = failure();
    dispatch("error", thrown);
    dispatch("unhandledrejection", failure());
    captureBoundary(failure());
    // The same error delivered again by the boundary must not duplicate a report.
    captureBoundary(thrown);
    captureBoundary(Object.assign(failure(), { digest: "server-already-reported" }));
    await vi.waitFor(() => expect(bodies).toHaveLength(3));
    for (const body of bodies) {
      expect(body).not.toContain("PRIVATE");
      const event = JSON.parse(body.trim().split("\n")[2]);
      expect(event.transaction).toBe("/invite/[token]");
      expect(event.sdk.settings.infer_ip).toBe("never");
      expect(event.exception.values).toHaveLength(3);
      expect(event.exception.values.filter((node: { mechanism: { parent_id?: number } }) => node.mechanism.parent_id === 0)).toHaveLength(2);
    }
  });

  it("RLT-106 I4: instrumentation-client with no DSN adds no listeners and sends nothing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const listen = vi.spyOn(target, "addEventListener");
    await import("../../instrumentation-client");
    initializeBrowserMonitoring(undefined);
    dispatch("error", failure()); dispatch("unhandledrejection", failure()); captureBoundary(failure());
    await Promise.resolve();
    expect(listen).not.toHaveBeenCalled(); expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("RLT-106: instrumentation-client installs exactly one pair of listeners with a DSN", async () => {
    vi.resetModules(); vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", dsn);
    const listen = vi.spyOn(target, "addEventListener");
    await import("../../instrumentation-client");
    initializeBrowserMonitoring(dsn);
    dispatch("error", failure()); dispatch("unhandledrejection", failure());
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    expect(listen.mock.calls.map(([type]) => type)).toEqual(["error", "unhandledrejection"]);
  });

  it("RLT-106: cross-origin Script error without an exception is dropped", async () => {
    initializeBrowserMonitoring(dsn);
    dispatch("error", null, "Script error.");
    await Promise.resolve(); expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("RLT-106: one page load caps all browser and boundary reports at ten", async () => {
    initializeBrowserMonitoring(dsn);
    for (let i = 0; i < 12; i++) { dispatch(i % 2 ? "error" : "unhandledrejection", failure()); captureBoundary(failure()); }
    await captureError(failure());
    expect(fakeFetch).toHaveBeenCalledTimes(10);
  });

  it.each(["2", "date"])("RLT-106: transport respects Retry-After %s on 429 without retrying dropped reports", async header => {
    vi.useFakeTimers();
    const until = Date.now() + 2000;
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 429, headers: { "Retry-After": header === "date" ? new Date(until).toUTCString() : header } }));
    const transport = createErrorTransport(dsn, fetch);
    const send = () => transport.send({ type: "event", event: buildErrorEvent(failure()) });
    await send(); await send();
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000); await send(); expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1001); await send(); expect(fetch).toHaveBeenCalledTimes(2);
  });
});
