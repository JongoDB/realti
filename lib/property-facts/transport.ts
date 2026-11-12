import "server-only";
import type { MissingReason, PropertyFactSource } from "./model";
import { MAX_CONCURRENT_REQUESTS, MAX_SOURCE_BYTES, MIN_RATE_LIMIT_MS } from "./sources";

export class SourceFailure extends Error {
  constructor(readonly reason: MissingReason, readonly retryAfter?: number) { super(reason); }
}
export function requestLimiter() {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function limited<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) throw new SourceFailure("timeout");
    if (active >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve, reject) => {
      const resume = () => { signal.removeEventListener("abort", abort); resolve(); };
      const abort = () => { const i = waiting.indexOf(resume); if (i >= 0) waiting.splice(i, 1); reject(new SourceFailure("timeout")); };
      waiting.push(resume); signal.addEventListener("abort", abort, { once: true });
    }); else active++;
    try {
      if (signal.aborted) throw new SourceFailure("timeout");
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next(); else active--;
    }
  };
}
export function boundedFetch(source: PropertyFactSource, fetchImpl: typeof fetch, now: () => number, signal: AbortSignal, limited: ReturnType<typeof requestLimiter>): typeof fetch {
  let bytes = 0;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const fixed = `${url.origin}${url.pathname}`;
    if (url.username || url.password || url.protocol !== "https:" || !source.allowedUrls.includes(fixed) || init?.body || init?.method && init.method !== "GET" || input instanceof Request && (input.method !== "GET" || input.body)) throw new SourceFailure("bad_response");
    return limited(async () => {
      const response = await fetchImpl(url, { ...init, method: "GET", redirect: "error", cache: "no-store", signal });
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let cancellation: Promise<void> | undefined;
      const cancel = () => cancellation ??= reader?.cancel().catch(() => {}) ?? Promise.resolve();
      let onAbort!: () => void;
      const aborted = new Promise<void>(resolve => {
        onAbort = () => { void cancel(); resolve(); };
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
      try {
        if (signal.aborted) throw new SourceFailure("timeout");
        if (response.status === 429) {
          const header = response.headers.get("retry-after");
          const requested = header && /^\d+(\.\d+)?$/.test(header.trim()) ? now() + Number(header) * 1000 : header ? Date.parse(header) : NaN;
          const valid = Number.isFinite(requested) && Number.isFinite(new Date(requested).getTime());
          throw new SourceFailure("rate_limit", Math.max(now() + MIN_RATE_LIMIT_MS, valid ? requested : 0));
        }
        if (!response.ok || response.redirected) throw new SourceFailure("source_error");
        const length = Number(response.headers.get("content-length"));
        if (Number.isFinite(length) && length > MAX_SOURCE_BYTES - bytes) throw new SourceFailure("bad_response");
        if (reader) while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > MAX_SOURCE_BYTES) throw new SourceFailure("bad_response");
          chunks.push(chunk.value);
        }
        if (signal.aborted) throw new SourceFailure("timeout");
      } catch (error) {
        // A rejected response still owns its outbound slot until its body closes.
        // The source's existing deadline also bounds a stalled underlying cancel.
        await Promise.race([cancel(), aborted]);
        if (signal.aborted) throw new SourceFailure("timeout");
        throw error;
      } finally { signal.removeEventListener("abort", onAbort); }
      const body = Buffer.concat(chunks);
      let parsed: unknown;
      try { parsed = JSON.parse(body.toString("utf8")); } catch { throw new SourceFailure("bad_response"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || "error" in parsed || "exceededTransferLimit" in parsed && parsed.exceededTransferLimit !== false) throw new SourceFailure("bad_response");
      return new Response(body, { status: response.status, headers: response.headers });
    }, signal);
  };
}
