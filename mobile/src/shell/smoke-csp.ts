import { cspDirectives } from '../../../lib/native/smoke-csp';

export function smokeCspScript(config: { server: string; serverOrigin: string; smokeCsp: boolean }): string | undefined {
  if (config.server !== 'local' || !config.smokeCsp) return undefined;
  try {
    const url = new URL(config.serverOrigin);
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'localhost' || !url.port || url.origin !== config.serverOrigin) return undefined;
  } catch { return undefined; }
  // Installed as a document-start WK user script. Events bubble from elements:
  // https://www.w3.org/TR/CSP3/#securitypolicyviolationevent
  return `(() => {
    const origin = ${JSON.stringify(config.serverOrigin)};
    if (location.origin !== origin || window.top !== window || window.__realtiSmokeCsp) return;
    window.__realtiSmokeCsp = true;
    const directives = ${JSON.stringify(cspDirectives)};
    const stringify = JSON.stringify;
    const send = report => {
      window.ReactNativeWebView?.postMessage(stringify({ version: 1, type: 'smoke-csp', payload: stringify(report) }));
    };
    window.__realtiSmokeCspFlush = checkpoint => send({ type: 'barrier', checkpoint });
    document.addEventListener('securitypolicyviolation', event => {
      let blockedOrigin = null;
      try { const value = new URL(event.blockedURI).origin; if (value !== 'null') blockedOrigin = value; } catch {}
      const directive = directives.includes(event.effectiveDirective) ? event.effectiveDirective : 'unknown';
      send({ type: 'violation', directive, blockedOrigin });
    }, true);
    send({ type: 'ready' });
  })(); true;`;
}

export function smokeCspFlushScript(checkpoint: string): string {
  return `window.__realtiSmokeCspFlush?.(${JSON.stringify(checkpoint)}); true;`;
}
