import { isExpected } from "./serialize";
import { normalizeRoute } from "./routes";

type Details = { route?: string; boundary?: boolean; handled?: boolean; correlationId?: string };
type Sink = (error: unknown, details: { route?: string; handled?: boolean; correlationId?: string }) => void | Promise<void>;
const key = Symbol.for("realti.private-error-capture");
type CaptureState = { sink?: Sink; seen: WeakSet<object>; digests: Set<string> };
const state = ((globalThis as typeof globalThis & { [key]?: CaptureState })[key] ??= { seen: new WeakSet(), digests: new Set() });
export function setErrorSink(sink: Sink) { state.sink = sink; }

export async function captureError(error: unknown, details: Details = {}) {
  try {
    if (isExpected(error)) return;
    if (!state.sink) return;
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
    await state.sink(error, { route: normalizeRoute(details.route), handled: details.handled, correlationId: details.correlationId });
  } catch { /* Quota, transport and serialization failures are non-fatal. */ }
}
