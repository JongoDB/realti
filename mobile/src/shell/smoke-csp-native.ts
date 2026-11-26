import { smokeCspEnvelopeSchema, smokeCspPayloadSchema, smokeCspPrefix, smokeCspUploadSchema,
  type SmokeCspViolation } from '../../../lib/native/smoke-csp';
import { buildConfig } from '../config/build';
import { isServerPage } from './bridge';

type Config = { server: string; serverOrigin: string; smokeCsp: boolean; smokeCspOrigin?: string };
function enabled(config: Config) {
  if (config.server !== 'local' || !config.smokeCsp) return false;
  try {
    const url = new URL(config.serverOrigin);
    const collector = new URL(config.smokeCspOrigin ?? '');
    return ['https:', 'http:'].includes(url.protocol) && url.hostname === 'localhost' && Boolean(url.port) && url.origin === config.serverOrigin &&
      collector.protocol === 'http:' && collector.hostname === 'localhost' && /^55\d{3}$/.test(collector.port) && collector.origin === config.smokeCspOrigin;
  } catch { return false; }
}

export function createSmokeCspRecorder(config: Config, send: typeof fetch = (...args) => fetch(...args)) {
  const violations: SmokeCspViolation[] = [];
  let documents = 0, invalidReports = 0, delivered = 0;
  let instance: string | undefined;
  let queue = Promise.resolve();
  let probe: ((checkpoint: string) => boolean) | undefined;
  let barrier: { checkpoint: string; finish(): void; fail(): void } | undefined;
  const identity = () => instance ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const capture = (event: { data: string; url: string }) => {
    // Remote builds return before inspecting the envelope or parsing its payload.
    if (!enabled(config) || !isServerPage(event.url, config.serverOrigin)) return false;
    if (typeof event.data !== 'string' || !event.data.startsWith(smokeCspPrefix)) return false;
    try {
      const value: unknown = JSON.parse(event.data);
      // Preserve ordinary JSON semantics, including duplicate keys: a final
      // non-CSP type still belongs to the unchanged ordinary bridge parser.
      if (!value || typeof value !== 'object' || !('type' in value) || value.type !== 'smoke-csp') return false;
      const envelope = smokeCspEnvelopeSchema.parse(value);
      const report = smokeCspPayloadSchema.parse(JSON.parse(envelope.payload));
      if (report.type === 'ready') documents++;
      else if (report.type === 'violation') violations.push({ directive: report.directive, blockedOrigin: report.blockedOrigin });
      else if (barrier?.checkpoint === report.checkpoint) barrier.finish();
    } catch { invalidReports++; }
    return true;
  };
  function waitForWebView(checkpoint: string): Promise<void> {
    if (!probe) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => pending.fail(), 20_000);
      const clear = () => { clearTimeout(timer); if (barrier === pending) barrier = undefined; };
      const pending = { checkpoint,
        finish() { clear(); resolve(); },
        fail() { clear(); reject(new Error('CSP WebView flush marker was not acknowledged')); },
      };
      barrier = pending;
      try { if (!probe?.(checkpoint)) pending.finish(); }
      catch { pending.fail(); }
    });
  }
  async function post(report: unknown) {
    const body = JSON.stringify(smokeCspUploadSchema.parse(report));
    const response = await send(`${config.smokeCspOrigin}/__realti_smoke/csp`, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Origin: config.serverOrigin }, body,
    });
    if (!response.ok) throw new Error('CSP flush was not acknowledged');
  }
  const flush = (checkpoint: string): Promise<void> => {
    if (!enabled(config)) return Promise.resolve();
    const operation = queue.then(async () => {
      // The marker uses the same ordered WK message channel as CSP events.
      await waitForWebView(checkpoint);
      while (delivered < violations.length) {
        await post({ type: 'violation', instance: identity(), index: delivered, ...violations[delivered] });
        delivered++;
      }
      await post({ type: 'checkpoint', instance: identity(), checkpoint, count: violations.length, documents, invalidReports });
    });
    queue = operation.catch(() => {});
    return operation;
  };
  return { capture, flush, registerBarrier(trigger: (checkpoint: string) => boolean) {
    if (!enabled(config)) return () => {};
    probe = trigger;
    return () => { if (probe === trigger) { probe = undefined; barrier?.fail(); } };
  } };
}

export const smokeCspRecorder = createSmokeCspRecorder(buildConfig);
export function handleSmokeCspFlushLink(path: string, initial: boolean): boolean {
  if (!enabled(buildConfig) || initial) return false;
  // React Native's URL only parses HTTP(S) hosts/paths. This private control
  // accepts one canonical literal shape, with no URI decoding or extra fields.
  const prefix = 'realti://smoke-csp/flush?checkpoint=';
  if (!path.startsWith(prefix)) return false;
  const checkpoint = path.slice(prefix.length);
  if (checkpoint.length !== 36 || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(checkpoint)) return false;
  // Failure yields no checkpoint at the collector, so the runner fails its bounded wait.
  void smokeCspRecorder.flush(checkpoint).catch(() => {});
  return true;
}
