import { isExpected } from "./serialize";
import { normalizeRoute } from "./routes";

type Details = { route?: string; boundary?: boolean; handled?: boolean; correlationId?: string; occurrence?: object };
type Sink = (error: unknown, details: { route?: string; handled?: boolean; correlationId?: string }) => void | Promise<void>;
const key = Symbol.for("realti.private-error-capture");
type RequestSeen = { objects: WeakSet<object>; digests: Set<string> };
type CaptureState = { sink?: Sink; seen: WeakSet<object>; requests: WeakMap<object, RequestSeen> };
const state = ((globalThis as typeof globalThis & { [key]?: CaptureState })[key] ??= { seen: new WeakSet(), requests: new WeakMap() });
export function setErrorSink(sink: Sink) { state.sink = sink; }

export async function captureError(error: unknown, details: Details = {}) {
  try {
    if (!state.sink || isExpected(error)) return;
    if (typeof error === "object" && error !== null) {
      const digest = (error as { digest?: unknown }).digest;
      // Client digest replacements belong to an already reported server error.
      if (details.boundary && typeof digest === "string" && digest) return;
      if (details.occurrence) {
        let request = state.requests.get(details.occurrence);
        if (!request) { request = { objects: new WeakSet(), digests: new Set() }; state.requests.set(details.occurrence, request); }
        if (request.objects.has(error) || typeof digest === "string" && request.digests.has(digest)) return;
        request.objects.add(error);
        if (typeof digest === "string" && digest && request.digests.size < 256) request.digests.add(digest);
      } else if (state.seen.has(error)) return;
      // Request-scoped checks above deliberately ignore this browser/catch set:
      // a later request must retain a recurring failure, even the same Error.
      state.seen.add(error);
    }
    await state.sink(error, { route: normalizeRoute(details.route), handled: details.handled, correlationId: details.correlationId });
  } catch { /* Quota, transport and serialization failures are non-fatal. */ }
}
