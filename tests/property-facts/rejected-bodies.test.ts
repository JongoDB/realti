import { afterEach, describe, expect, it, vi } from "vitest";
import type { PropertyFactSource } from "../../lib/property-facts/model";
import { nationalSources } from "../../lib/property-facts/sources";
import { boundedFetch, requestLimiter } from "../../lib/property-facts/transport";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const endpoint = "https://public-records.invalid/query";
const source = (id: PropertyFactSource["id"]): PropertyFactSource => ({
  ...nationalSources.find(source => source.id === id)!, enabled: true, allowedUrls: [endpoint],
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe("docs/specs/property-facts.md — rejected response body cleanup", () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ["429", 429, {}, "rate_limit"],
    ["503", 503, {}, "source_error"],
    ["redirect", 302, { Location: "https://unregistered.invalid/query" }, "source_error"],
    ["oversized Content-Length", 200, { "Content-Length": "1048577" }, "bad_response"],
    ["streamed byte overflow", 200, {}, "bad_response"],
  ] as const)("awaits cancellation of %s before admitting the next queued request", async (kind, status, headers, reason) => {
    const cancellation = deferred(), progressed = deferred();
    const events: string[] = [], close: (() => void)[] = [];
    let open = 0, peak = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      const id = close.length + 1;
      open++; peak = Math.max(peak, open);
      events.push(`start:${id}`);
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      let live = true, cancelling = false;
      const finish = () => {
        if (!live) return;
        live = false; open--;
        if (!cancelling) {
          controller.enqueue(new TextEncoder().encode('{"features":[]}'));
          controller.close();
        }
      };
      close.push(finish);
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          controller = stream;
          if (id === 1 && kind === "streamed byte overflow") stream.enqueue(new Uint8Array(1_048_577));
        },
        async cancel() {
          cancelling = true;
          events.push(`cancel:start:${id}`);
          progressed.resolve();
          if (id === 1) await cancellation.promise;
          finish();
          events.push(`cancel:done:${id}`);
        },
      });
      if (id === 3) progressed.resolve();
      return new Response(body, id === 1 ? { status, headers } : undefined);
    });
    const limited = requestLimiter(), signal = new AbortController().signal;
    const a = boundedFetch(source("fema.flood"), fetchImpl, () => NOW, signal, limited);
    const b = boundedFetch(source("epa.water"), fetchImpl, () => NOW, signal, limited);
    const rejected = a(`${endpoint}?request=1`).catch(error => error);
    const second = b(`${endpoint}?request=2`), third = b(`${endpoint}?request=3`);
    try {
      // The old transport admits request 3; fixed transport reaches cancel and waits.
      await progressed.promise;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(peak).toBeLessThanOrEqual(2);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(events).toContain("cancel:start:1");
      expect(events).not.toContain("cancel:done:1");
      cancellation.resolve();
      expect(await rejected).toMatchObject({ reason });
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
      expect(events.indexOf("cancel:done:1")).toBeLessThan(events.indexOf("start:3"));
      expect(peak).toBeLessThanOrEqual(2);
    } finally {
      cancellation.resolve();
      await rejected;
      for (const finish of close) finish();
      await Promise.all([second, third]);
    }
    expect(open).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("a never-resolving cancel holds its slot only until the source's 3-second abort deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const controller = new AbortController(), progressed = deferred();
    const events: string[] = [], close: (() => void)[] = [];
    let open = 0, peak = 0, settled = false;
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const id = close.length + 1;
      open++; peak = Math.max(peak, open);
      events.push(`start:${id}`);
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      let live = true, cancelling = false;
      const finish = () => {
        if (!live) return;
        live = false; open--;
        if (!cancelling) { stream.enqueue(new TextEncoder().encode('{"features":[]}')); stream.close(); }
      };
      close.push(finish);
      // Fetch's signal also closes the underlying wire when cancellation stalls.
      if (id === 1) init!.signal!.addEventListener("abort", () => { events.push("abort:1"); finish(); }, { once: true });
      if (id === 3) progressed.resolve();
      return new Response(new ReadableStream<Uint8Array>({
        start(value) { stream = value; },
        cancel() {
          cancelling = true;
          events.push(`cancel:start:${id}`);
          progressed.resolve();
          return new Promise<void>(() => {});
        },
      }), { status: id === 1 ? 429 : 200 });
    });
    const limited = requestLimiter();
    const a = boundedFetch(source("fema.flood"), fetchImpl, () => NOW, controller.signal, limited);
    const b = boundedFetch(source("epa.water"), fetchImpl, () => NOW, new AbortController().signal, limited);
    const rejected = a(endpoint).catch(error => { settled = true; return error; });
    const second = b(endpoint), third = b(endpoint);
    const deadline = setTimeout(() => controller.abort(), 3000);
    try {
      await progressed.promise;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(events).toContain("cancel:start:1");
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(2999);
      expect(settled).toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await rejected).toMatchObject({ reason: "timeout" });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(events.indexOf("abort:1")).toBeLessThan(events.indexOf("start:3"));
      expect(peak).toBeLessThanOrEqual(2);
    } finally {
      clearTimeout(deadline);
      controller.abort();
      await rejected;
      for (const finish of close) finish();
      await Promise.all([second, third]);
    }
    expect(open).toBe(0);
  });
});
