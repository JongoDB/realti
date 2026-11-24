import { appVersion, appCommit } from "../version";
import { serializeError, isExpected } from "./serialize";
import { normalizeRoute } from "./routes";
import { validSentryDsn } from "./dsn";
import { setErrorSink } from "./capture";

export type ErrorEvent = {
  event_id: string;
  timestamp: number;
  platform: "javascript";
  level: "error";
  sdk: { name: "realti.observability"; version: string; settings: { infer_ip: "never" } };
  release: string;
  environment: string;
  transaction?: string;
  exception: { values: { type: string; value: string; stacktrace: { frames: { filename: string; lineno: number; colno: number }[] }; mechanism: { type: "generic"; handled: boolean; exception_id: number; parent_id?: number; is_exception_group?: boolean } }[] };
};

// Private snapshots are created only by the shared serializer. The transport
// cannot emit arbitrary caller objects or properties added after scrubbing.
const snapshots = new WeakMap<object, { id: string; json: string }>();
function versionName() {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(appVersion) ? appVersion : "unversioned";
}
export function releaseName() {
  const version = versionName();
  return /^[a-f0-9]{7,40}$/i.test(appCommit) ? `${version}+${appCommit}` : version;
}
export function buildErrorEvent(error: unknown, details: { route?: string; handled?: boolean; correlationId?: string } = {}): ErrorEvent | null {
  try {
    if (isExpected(error)) return null;
    const graph = serializeError(error);
    if (!graph) return null;
    const parents = new Map<number, number>();
    for (const node of graph.nodes) {
      for (const child of [node.cause, ...(node.errors ?? [])]) {
        // The log graph preserves shared/cyclic links. Sentry receives a tree,
        // with each child linked to its first parent and the root always last.
        if (child !== undefined && child > node.id && !parents.has(child)) parents.set(child, node.id);
      }
    }
    const route = normalizeRoute(details.route);
    const correlationId = details.correlationId;
    const environment = process.env.REALTI_ENVIRONMENT ?? process.env.VERCEL_ENV;
    const event: ErrorEvent = {
      event_id: typeof correlationId === "string" && /^[a-f0-9]{32}$/.test(correlationId) ? correlationId : crypto.randomUUID().replaceAll("-", ""),
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "error",
      sdk: { name: "realti.observability", version: versionName(), settings: { infer_ip: "never" } },
      release: releaseName(),
      environment: ["production", "preview", "development"].includes(environment ?? "") ? environment! : "local",
      ...(route ? { transaction: route } : {}),
      exception: { values: graph.nodes.toReversed().map(node => ({
        type: node.type,
        value: node.message,
        stacktrace: { frames: node.stack.toReversed().map(location => ({ ...location })) },
        mechanism: {
          type: "generic", handled: details.handled === true, exception_id: node.id,
          ...(parents.has(node.id) ? { parent_id: parents.get(node.id)! } : {}),
          ...(node.errors ? { is_exception_group: true } : {}),
        },
      })) },
    };
    snapshots.set(event, { id: event.event_id, json: JSON.stringify(event) });
    return event;
  } catch { return null; }
}

export function createErrorTransport(dsn: string, send: typeof fetch = globalThis.fetch) {
  if (!validSentryDsn(dsn)) throw new Error("NEXT_PUBLIC_SENTRY_DSN: invalid ingest DSN");
  const parsed = new URL(dsn);
  const endpoint = `${parsed.origin}/api${parsed.pathname}/envelope/`;
  const pending = new Set<Promise<void>>();
  let retryAfter = 0;
  async function transmit(item: unknown) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    try {
      const candidate = item as { type?: unknown; event?: unknown } | null;
      if (candidate?.type !== "event" || !candidate.event || typeof candidate.event !== "object") return;
      const snapshot = snapshots.get(candidate.event);
      if (!snapshot) return;
      snapshots.delete(candidate.event);
      const body = `${JSON.stringify({ event_id: snapshot.id, sent_at: new Date().toISOString(), dsn })}\n{"type":"event"}\n${snapshot.json}\n`;
      const response = await Promise.race([
        send(endpoint, {
          method: "POST", body, keepalive: true, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
          headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7,sentry_key=${parsed.username}` },
          signal: controller.signal,
        }),
        new Promise<void>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(); }, 1500); }),
      ]);
      if (response?.status === 429) {
        const header = response.headers.get("Retry-After");
        const seconds = header !== null && /^\d+(?:\.\d+)?$/.test(header) ? Number(header) : undefined;
        const until = seconds !== undefined ? Date.now() + seconds * 1000 : Date.parse(header ?? "");
        retryAfter = Number.isFinite(until) ? Math.max(Date.now(), until) : Date.now() + 60_000;
      }
    } catch { /* No retries, console output or rejected application promises. */ }
    finally { if (timer) clearTimeout(timer); }
  }
  return {
    send(item: unknown): Promise<void> {
      // Bound in-flight memory/work during a failure storm. Losing diagnostics
      // to quota or an unavailable service never holds up application work.
      if (pending.size >= 32 || Date.now() < retryAfter) return Promise.resolve();
      const task = transmit(item);
      pending.add(task);
      void task.then(() => pending.delete(task));
      return task;
    },
    async flush() { await Promise.all([...pending]); },
  };
}

export function initializeMonitoring(dsn: string | undefined, send?: typeof fetch, maxReports = Infinity) {
  if (!dsn?.trim()) return;
  const transport = createErrorTransport(dsn, send);
  let reports = 0;
  setErrorSink(async (error, details) => {
    if (reports >= maxReports) return;
    const event = buildErrorEvent(error, details);
    if (event) { reports++; await transport.send({ type: "event", event }); }
  });
  return transport;
}
