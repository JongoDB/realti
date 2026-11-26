export type NativeRoute = { kind: 'homes'; path: string };
const homesPath = /^\/s\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i;

// Only the shipped homes list is native. The API owns query normalization.
export function nativeRoute(value: string, origin: string): NativeRoute | null {
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password || /[\\\s]/.test(value)) return null;
    if (!homesPath.test(url.pathname)) return null;
    return { kind: 'homes', path: `${url.pathname}${url.search}` };
  } catch { return null; }
}

// Install before Next starts. Anchor capture prevents Link's click navigation;
// the GET RSC boundary also prevents eager prefetch and programmatic RSC reads.
// A local HTML response sends Next's non-Flight fallback through the ordinary
// top-frame navigation policy, without a request for the homes document.
// A Server Action redirect may already include server-rendered homes Flight;
// this client boundary cannot prevent that server-side work.
export function nativeNavigationScript(origin: string): string {
  return `(() => {
    if (window.__realtiNativeRouting) return;
    window.__realtiNativeRouting = true;
    const origin = ${JSON.stringify(origin)};
    if (window.history && window.ReactNativeWebView && window.crypto?.randomUUID) {
      const history = window.history;
      const stamp = value => {
        const valueStamp = value?.__realtiNativeHistory;
        return valueStamp && typeof valueStamp.documentId === 'string' && /^[0-9a-f-]{36}$/i.test(valueStamp.documentId) && Number.isSafeInteger(valueStamp.position) && valueStamp.position >= 0 ? valueStamp : null;
      };
      const initial = stamp(history.state);
      const documentId = initial?.documentId ?? window.crypto.randomUUID();
      let position = initial?.position ?? 0;
      let maximum = position;
      const publish = (action, value) => {
        if (window.location.origin !== undefined && window.location.origin !== origin) return;
        const url = new URL(window.location.href);
        const href = url.pathname + url.search + url.hash;
        if (url.origin !== origin || href.length > 2048 || ['api', '_next'].includes(url.pathname.split('/')[1])) return;
        window.ReactNativeWebView.postMessage(JSON.stringify({ version: 1, type: 'history', action, href, documentId: value.documentId, position: value.position }));
      };
      for (const [method, action] of [['pushState', 'push'], ['replaceState', 'replace']]) {
        const original = history[method];
        history[method] = function(data, title, href) {
          // Next uses objects/null. Other state types retain their exact browser behavior.
          if (data !== null && data !== undefined && Object.prototype.toString.call(data) !== '[object Object]') return original.apply(this, arguments);
          const next = action === 'push' ? maximum + 1 : position;
          if (!Number.isSafeInteger(next)) return original.apply(this, arguments);
          const value = { documentId, position: next };
          const args = Array.from(arguments);
          args[0] = { ...data, __realtiNativeHistory: value };
          const result = original.apply(this, args);
          position = next; maximum = Math.max(maximum, next);
          // RNC's original wrapper queues its notification; this hint arrives first.
          publish(action, value);
          return result;
        };
      }
      window.addEventListener('popstate', event => {
        const value = stamp(event.state);
        if (!value) return;
        position = value.position; maximum = Math.max(maximum, position);
        publish('pop', value);
      }, true);
    }
    const homes = new RegExp(${JSON.stringify(homesPath.source)}, 'i');
    const nativeURL = value => {
      try {
        const url = new URL(value, window.location.href);
        return url.origin === origin && !url.username && !url.password && homes.test(url.pathname) ? url : null;
      } catch { return null; }
    };
    const fetchPage = window.fetch;
    window.fetch = function(input, init) {
      const url = nativeURL(typeof input === 'string' || input instanceof URL ? input : input?.url);
      if (!url) return fetchPage.apply(this, arguments);
      const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase();
      const headers = new Headers(init?.headers ?? input?.headers);
      // Next 16.4.6 uses RSC: 1 for both navigation and prefetch GETs.
      // In particular, POST Server Actions and ordinary fetches pass through.
      if (method !== 'GET' || headers.get('RSC') !== '1') return fetchPage.apply(this, arguments);
      const signal = init?.signal === undefined ? input?.signal : init.signal;
      return Promise.resolve().then(() => {
        if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
        const response = new Response('', { status: 200, headers: { 'content-type': 'text/html' } });
        Object.defineProperty(response, 'url', { value: url.href });
        return response;
      });
    };
    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button && event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target?.closest ? event.target : event.target?.parentElement;
      const link = target?.closest('a[href]');
      const url = link && nativeURL(link.href);
      if (!url) return;
      event.preventDefault(); event.stopImmediatePropagation();
      window.location.assign(url.href);
    }, true);
  })(); true;`;
}
