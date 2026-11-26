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

export type HybridEntry = { kind: 'native' | 'web'; path: string };
export class HybridHistory {
  private entries: HybridEntry[] = [];
  current() { return this.entries.at(-1) ?? null; }
  previous() { return this.entries.at(-2) ?? null; }
  navigate(entry: HybridEntry, mode: 'push' | 'replace') {
    const current = this.current();
    if (current?.kind === entry.kind && current.path === entry.path) return;
    if (mode === 'replace' && this.entries.length) this.entries[this.entries.length - 1] = entry;
    else this.entries.push(entry);
  }
  back() {
    if (this.entries.length < 2) return null;
    this.entries.pop();
    return this.current();
  }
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
