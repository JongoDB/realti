import type { BaseTransportOptions, Envelope, EventEnvelope, ErrorEvent, Event, EventHint, Options, Transport } from "@sentry/core";
import { serializeError, isExpected, type CauseGraph } from "./serialize";
import { normalizeRoute } from "./routes";
import { validSentryDsn } from "./dsn";
import { setErrorSink } from "./capture";

// A transport never trusts an SDK-mutated payload. It sends the private snapshot
// built by beforeSend, once, and discards all SDK envelope metadata.
const approved = new Map<string, ErrorEvent>();
const hexId = /^[a-f0-9]{32}$/i;
function eventFromGraph(graph: CauseGraph, id: string, route?: string): ErrorEvent {
  const release = process.env.REALTI_COMMIT;
  return {
    type: undefined,
    event_id: id,
    level: "error",
    ...(release && /^[a-f0-9]{7,40}$/i.test(release) ? { release } : {}),
    ...(route ? { transaction: route } : {}),
    exception: { values: graph.nodes.map(node => ({
      type: node.type,
      value: node.message,
      stacktrace: { frames: node.stack.map(location => ({ ...location })) },
      mechanism: {
        type: "generic",
        handled: true,
        data: { id: String(node.id), code: node.code, ...(node.cause !== undefined ? { cause: String(node.cause) } : {}), ...(node.errors ? { errors: node.errors.join(",") } : {}), truncated: graph.truncated },
      },
    })) },
  };
}

export function beforeSend(event: Event, hint: EventHint = {}): ErrorEvent | null {
  try {
    if (event.type !== undefined || !hexId.test(event.event_id ?? "") || isExpected(hint.originalException)) return null;
    const graph = serializeError(hint.originalException);
    if (!graph) return null;
    const safe = eventFromGraph(graph, event.event_id!, normalizeRoute(event.transaction));
    if (approved.size >= 256) approved.delete(approved.keys().next().value!);
    approved.set(safe.event_id!, JSON.parse(JSON.stringify(safe)) as ErrorEvent);
    return safe;
  } catch { return null; }
}

type TransportFactory = (options: BaseTransportOptions) => Transport;
export function createErrorTransport(factory: TransportFactory): TransportFactory {
  return options => {
    let delegate: Transport | undefined;
    return {
      async send(envelope: Envelope) {
        try {
          // Reject the entire envelope, including a mixed event/attachment batch.
          if (!envelope[1].length || envelope[1].some(([header]) => header.type !== "event")) return {};
          const safeItems: EventEnvelope[1] = [];
          for (const [, payload] of envelope[1]) {
            const id = (payload as Event)?.event_id;
            const safe = id && approved.get(id);
            if (!safe) return {};
            approved.delete(id);
            safeItems.push([{ type: "event" }, safe]);
          }
          delegate ??= factory(options);
          return await delegate.send([{ event_id: (safeItems[0][1] as Event).event_id!, sent_at: new Date().toISOString() }, safeItems]);
        } catch { return {}; }
      },
      async flush(timeout) {
        try { return delegate ? await delegate.flush(timeout) : true; } catch { return false; }
      },
    };
  };
}

export type MonitoringSdk = {
  init(options: Options): unknown;
  captureEvent(event: Event, hint?: EventHint): unknown;
  transport: TransportFactory;
};
export async function initializeMonitoring(dsn: string | undefined, load: () => Promise<MonitoringSdk>) {
  if (!dsn?.trim()) return;
  if (!validSentryDsn(dsn)) throw new Error("NEXT_PUBLIC_SENTRY_DSN: invalid ingest DSN");
  try {
    const sdk = await load();
    sdk.init({
      dsn,
      // Removes BrowserSession / ProcessSession and all automatic breadcrumbs.
      defaultIntegrations: false,
      integrations: [],
      sendDefaultPii: false,
      maxBreadcrumbs: 0,
      beforeBreadcrumb: () => null,
      beforeSend,
      beforeSendTransaction: () => null,
      enableLogs: false,
      enableMetrics: false,
      sendClientReports: false,
      transport: createErrorTransport(sdk.transport),
    });
    setErrorSink((error, { route }) => {
      sdk.captureEvent({ level: "error", ...(route ? { transaction: route } : {}) }, { originalException: error });
    });
  } catch { /* SDK/transport failures must never affect requests or hydration. */ }
}
