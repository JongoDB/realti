import { Buffer } from 'node:buffer';
import { smokeCspUploadSchema } from '../../lib/native/smoke-csp.ts';

/** Separate from the app's server so the unreachable check still has an evidence channel. */
export function createCspCollector({ origin, onReport }) {
  const clients = new Map();
  const waits = new Map();
  const reject = (checkpoint, message) => {
    const wait = waits.get(checkpoint);
    if (wait) { wait.cleanup(); waits.delete(checkpoint); wait.reject(new Error(message)); }
  };
  function accept(value) {
    const parsed = smokeCspUploadSchema.safeParse(value);
    if (!parsed.success) { onReport(null); return 400; }
    const report = parsed.data;
    const client = clients.get(report.instance) ?? { records: [], documents: 0 };
    clients.set(report.instance, client);
    if (report.type === 'violation') {
      const record = { directive: report.directive, blockedOrigin: report.blockedOrigin };
      if (report.index > client.records.length || report.index < client.records.length && JSON.stringify(client.records[report.index]) !== JSON.stringify(record)) {
        onReport(null); return 409;
      }
      if (report.index === client.records.length) { client.records.push(record); onReport(report); }
      return 204;
    }
    if (report.count !== client.records.length || report.documents < client.documents || report.invalidReports) {
      onReport(null); reject(report.checkpoint, 'CSP flush evidence is incomplete'); return 409;
    }
    client.documents = report.documents;
    onReport(report);
    const wait = waits.get(report.checkpoint);
    if (wait) { wait.cleanup(); waits.delete(report.checkpoint); wait.resolve(report); }
    return 204;
  }
  return {
    waitForCspFlush(checkpoint, signal) {
      if (waits.has(checkpoint)) throw new Error('CSP flush checkpoint is already pending');
      return new Promise((resolve, fail) => {
        const timer = setTimeout(() => reject(checkpoint, 'CSP flush was not acknowledged within 20 seconds'), 20_000);
        const abort = () => reject(checkpoint, 'CSP flush interrupted');
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
        waits.set(checkpoint, { cleanup, resolve, reject: fail });
        if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
      });
    },
    handle(request, response) {
      if (new URL(request.url, 'http://localhost').pathname !== '/__realti_smoke/csp') return false;
      const reply = status => { response.writeHead(status, { 'Cache-Control': 'no-store' }); response.end(); };
      if (request.method !== 'POST' || request.url !== '/__realti_smoke/csp') { request.resume(); reply(405); return true; }
      if (request.headers.origin !== origin) { request.resume(); reply(403); return true; }
      if (request.headers.referer) { onReport(null); request.resume(); reply(400); return true; }
      if (Number(request.headers['content-length']) > 2048) { onReport(null); request.resume(); reply(413); return true; }
      void (async () => {
        try {
          const chunks = []; let bytes = 0;
          for await (const chunk of request) {
            bytes += chunk.length;
            if (bytes > 2048) { onReport(null); reply(413); return; }
            chunks.push(chunk);
          }
          reply(accept(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        } catch { onReport(null); if (!response.destroyed) reply(400); }
      })();
      return true;
    },
    stop() { for (const checkpoint of waits.keys()) reject(checkpoint, 'CSP flush stopped before acknowledgment'); },
    accept,
  };
}
