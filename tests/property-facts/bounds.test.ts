import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { boundedFetch, requestLimiter, SourceFailure } from "../../lib/property-facts/transport";
import { nationalSources } from "../../lib/property-facts/sources";
import type { PropertyFactSource } from "../../lib/property-facts/model";
import { insertUser, resetApp } from "../helpers/db";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const urls = ["https://public-records.invalid/zones/query", "https://public-records.invalid/panels/query"];
const source = (id: PropertyFactSource["id"] = "fema.flood"): PropertyFactSource => ({
  ...nationalSources.find(source => source.id === id)!, enabled: true, allowedUrls: urls,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function jsonBytes(size: number) {
  // ASCII JSON envelope is 11 bytes, so the fixture's wire size is exact.
  return `{"data":"${"x".repeat(size - 11)}"}`;
}

describe("docs/specs/property-facts.md — transport bounds", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("shares two outbound slots across adapters and retains each slot through body reading", async () => {
    const limited = requestLimiter();
    const aController = new AbortController(), bController = new AbortController();
    const releases: (() => void)[] = [];
    let active = 0, peak = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      active++;
      peak = Math.max(peak, active);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          releases.push(() => {
            active--;
            controller.enqueue(new TextEncoder().encode('{"features":[]}'));
            controller.close();
          });
        },
      }));
    });
    const a = boundedFetch(source(), fetchImpl, () => NOW, aController.signal, limited);
    const b = boundedFetch(source("epa.water"), fetchImpl, () => NOW, bController.signal, limited);
    const options: RequestInit = { cache: "force-cache", redirect: "follow" };
    const results = Promise.all([
      a(`${urls[0]}?source=a`, options), b(`${urls[0]}?source=b`, options),
      a(`${urls[1]}?source=a`, options), b(`${urls[1]}?source=b`, options),
    ]);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    // Both sets of headers arrived. Slow bodies must still own the slots.
    await Promise.resolve();
    expect(active).toBe(2);
    expect(releases).toHaveLength(2);
    releases[0]();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    expect(active).toBe(2);
    releases[1]();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(4));
    releases[2](); releases[3]();
    expect(await Promise.all((await results).map(response => response.json()))).toEqual(Array.from({ length: 4 }, () => ({ features: [] })));
    expect(peak).toBe(2);
    expect(active).toBe(0);
    for (const [, init] of fetchImpl.mock.calls) expect(init).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.signal)).toEqual([aController.signal, bController.signal, aController.signal, bController.signal]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("cancels a queued request without sending it and leaves the shared limiter usable", async () => {
    const limited = requestLimiter();
    const responses = [deferred<Response>(), deferred<Response>()];
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => responses[0].promise).mockImplementationOnce(() => responses[1].promise).mockResolvedValue(Response.json({ ok: true }));
    const normal = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, limited);
    const queuedController = new AbortController();
    const queued = boundedFetch(source("epa.water"), fetchImpl, () => NOW, queuedController.signal, limited);
    const first = normal(urls[0]), second = normal(urls[1]);
    const aborted = queued(urls[0]).catch(error => error);
    queuedController.abort();
    expect(await aborted).toMatchObject({ reason: "timeout" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    responses[0].resolve(Response.json({ ok: true })); responses[1].resolve(Response.json({ ok: true }));
    await Promise.all([first, second]);
    expect(await (await normal(urls[0])).json()).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([0, 1])("counts combined bytes across a source's multiple requests (overage %i)", async overage => {
    const bodies = [jsonBytes(524_288), jsonBytes(524_288 + overage)];
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(bodies[0])).mockResolvedValueOnce(new Response(bodies[1]));
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    expect((await (await fetchSource(urls[0])).json()).data).toHaveLength(524_277);
    if (overage) await expect(fetchSource(urls[1])).rejects.toMatchObject({ reason: "bad_response" });
    else expect((await (await fetchSource(urls[1])).json()).data).toHaveLength(524_277);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("aggregates concurrent response bytes for one source", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(jsonBytes(700_000)));
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    const results = await Promise.allSettled([fetchSource(urls[0]), fetchSource(urls[1])]);
    const failures = results.filter(result => result.status === "rejected");
    expect(failures.length).toBeGreaterThan(0);
    for (const failure of failures) expect(failure).toMatchObject({ reason: { reason: "bad_response" } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("counts multibyte chunks by bytes and cancels the upstream stream at the combined cap", async () => {
    const cancel = vi.fn();
    const second = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"data":"${"é".repeat(300_000)}"}`));
        // An open stream must be canceled as soon as its chunk exceeds the cap.
      },
      cancel,
    }));
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(jsonBytes(600_000))).mockResolvedValueOnce(second);
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    await fetchSource(urls[0]);
    await expect(fetchSource(urls[1])).rejects.toMatchObject({ reason: "bad_response" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("gives different sources independent byte budgets while sharing request slots", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(jsonBytes(700_000)));
    const limited = requestLimiter(), signal = new AbortController().signal;
    const a = boundedFetch(source(), fetchImpl, () => NOW, signal, limited);
    const b = boundedFetch(source("epa.water"), fetchImpl, () => NOW, signal, limited);
    expect((await Promise.all([a(urls[0]), b(urls[1])])).map(response => response.status)).toEqual([200, 200]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects unregistered endpoints before any outbound request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    for (const url of ["https://elsewhere.invalid/zones/query", "https://public-records.invalid/unregistered/query", "http://public-records.invalid/zones/query"]) {
      await expect(fetchSource(url)).rejects.toMatchObject({ reason: "bad_response" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["followed redirect", "HTTP 503"])("rejects %s without a redirect request or inline retry", async failure => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      if (failure === "HTTP 503") return new Response(null, { status: 503 });
      const response = Response.json({ features: [] });
      Object.defineProperty(response, "redirected", { value: true });
      return response;
    });
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    await expect(fetchSource(urls[0])).rejects.toMatchObject({ reason: "source_error" });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: "error", cache: "no-store" });
  });

  it.each([
    [null, NOW + 900_000],
    ["not a retry date", NOW + 900_000],
    ["-999", NOW + 900_000],
    ["1", NOW + 900_000],
    ["3600", NOW + 3_600_000],
    ["Thu, 12 Nov 2026 13:00:00 GMT", NOW + 3_600_000],
    ["9".repeat(400), NOW + 900_000],
    ["9".repeat(24), NOW + 900_000],
  ])("429 Retry-After %s yields a serializable cooldown without an inline retry", async (header, expected) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 429, headers: header === null ? {} : { "Retry-After": header } }));
    const fetchSource = boundedFetch(source(), fetchImpl, () => NOW, new AbortController().signal, requestLimiter());
    const failure = await fetchSource(urls[0]).catch(error => error);
    expect(failure).toBeInstanceOf(SourceFailure);
    expect(failure.reason).toBe("rate_limit");
    expect(failure.retryAfter).toBe(expected);
    expect(new Date(failure.retryAfter).toISOString()).toBe(new Date(expected).toISOString());
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  describe("ensureHomeFacts source deadline (isolated PGlite, no DTO reader)", () => {
    let actor: string, searchId: string, homeId: string;
    beforeEach(async () => {
      await resetApp();
      actor = (await insertUser("facts-bounds@example.com")).id;
      const search = await createSearch(actor, "Transport bounds");
      if (!search.ok) throw new Error("search");
      searchId = search.searchId;
      const home = await saveHome(actor, searchId, { url: "https://example.com/transport-bounds" });
      if (!home.ok) throw new Error("home");
      homeId = home.homeId;
    });

    it.each(["headers", "body"])("cancels stalled %s at 3 seconds and persists timeout rather than leaving a live lease", async stage => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const started = deferred<AbortSignal>();
      const bodyStarted = deferred<void>();
      const aborted = vi.fn();
      const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
        const signal = init!.signal!;
        started.resolve(signal);
        if (stage === "headers") return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => { aborted(); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
        });
        // Headers use the first second of the same source-wide budget.
        await new Promise(resolve => setTimeout(resolve, 1000));
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"features":'));
            signal.addEventListener("abort", () => { aborted(); controller.error(new DOMException("Aborted", "AbortError")); }, { once: true });
          },
          pull() { bodyStarted.resolve(); return new Promise<void>(() => {}); },
        }));
      });
      const loadFinished = vi.fn();
      const adapter: PropertyFactSource = {
        ...source(), input: "national",
        load: async (_context, deps) => {
          await deps.fetchImpl(urls[0]);
          loadFinished();
          return { status: "missing", reason: "no_match", facts: {} };
        },
      };
      let finished = false;
      const running = ensureHomeFacts(actor, searchId, homeId, { sources: [adapter], fetchImpl, now: () => NOW }).then(() => { finished = true; });
      const signal = await started.promise;
      if (stage === "body") {
        await vi.advanceTimersByTimeAsync(1000);
        await bodyStarted.promise;
        await vi.advanceTimersByTimeAsync(1999);
      } else await vi.advanceTimersByTimeAsync(2999);
      expect(signal.aborted).toBe(false);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await running;
      expect(signal.aborted).toBe(true);
      expect(aborted).toHaveBeenCalledOnce();
      expect(loadFinished).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledOnce();
      const [stored] = await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, adapter.id)));
      expect(stored).toMatchObject({ status: "unavailable", reason: "timeout", attemptId: null, leaseUntil: null, retryAfter: new Date(NOW + 86_400_000) });
    });
  });
});
