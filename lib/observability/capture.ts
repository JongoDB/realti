import { isExpected } from "./serialize";
import { normalizeRoute } from "./routes";

type Details = { route?: string; boundary?: boolean };
type Sink = (error: unknown, details: { route?: string }) => void;
const key = Symbol.for("realti.private-error-capture");
type CaptureState = { sink?: Sink; seen: WeakSet<object>; digests: Set<string>; queue?: [unknown, Details][] };
const state = ((globalThis as typeof globalThis & { [key]?: CaptureState })[key] ??= { seen: new WeakSet(), digests: new Set() });
export function enableCaptureQueue() { if (!state.sink) state.queue ??= []; }
export function setErrorSink(sink: Sink) {
  state.sink = sink;
  const pending = state.queue ?? [];
  state.queue = undefined;
  for (const [error, details] of pending) captureError(error, details);
}

export function captureError(error: unknown, details: Details = {}) {
  try {
    if (isExpected(error)) return;
    if (!state.sink) {
      if (state.queue && state.queue.length < 32) state.queue.push([error, details]);
      return;
    }
    if (typeof error === "object" && error !== null) {
      const digest = (error as { digest?: unknown }).digest;
      // A digest in a client boundary is a server report. Never send its
      // deliberately redacted React replacement as a second exception.
      if (typeof digest === "string" && digest) {
        if (details.boundary || state.digests.has(digest)) return;
        if (state.digests.size >= 256) state.digests.delete(state.digests.values().next().value!);
        state.digests.add(digest);
      }
      if (state.seen.has(error)) return;
      state.seen.add(error);
    }
    state.sink(error, { route: normalizeRoute(details.route) });
  } catch { /* Quota, transport and serialization failures are non-fatal. */ }
}
