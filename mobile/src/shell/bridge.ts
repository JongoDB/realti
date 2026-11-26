import { navItemSchema, pageMessageSchema, type PageMessage } from '../../../lib/native/bridge';

export function isServerPage(value: string, origin: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password &&
      (url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === 'localhost');
  } catch { return false; }
}

export function readPageMessage(event: { data: string; url: string }, origin: string): PageMessage | null {
  // iOS reports the sending frame's URL. DENY framing on all Realti responses
  // means a server-origin sender is the main frame (webview-contract.test.ts).
  if (!isServerPage(event.url, origin)) return null;
  try {
    let message: unknown = JSON.parse(event.data);
    if (message && typeof message === 'object' && 'type' in message && message.type === 'chrome' && 'nav' in message && Array.isArray(message.nav)) {
      // Bound what arrived before dropping additive keys this app cannot render.
      if (message.nav.length > 5) return null;
      const known = [];
      for (const item of message.nav) {
        if (!item || typeof item !== 'object' || typeof item.key !== 'string') return null;
        if (navItemSchema.shape.key.safeParse(item.key).success) known.push(item);
      }
      message = { ...message, nav: known };
    }
    const parsed = pageMessageSchema.safeParse(message);
    if (!parsed.success) return null;
    if (parsed.data.type === 'share' && (!isServerPage(parsed.data.url, origin) || new URL(parsed.data.url).protocol !== 'https:')) return null;
    return parsed.data;
  } catch { return null; }
}

export function navigateScript(href: string, mode: 'replace' | 'push') {
  return `window.__realti?.navigate(${JSON.stringify(href)},${JSON.stringify(mode)}); true;`;
}
export function pageScript(method: 'refresh' | 'scrollTop') {
  return `window.__realti?.[${JSON.stringify(method)}](); true;`;
}
export function assignScript(url: string) {
  return `location.assign(${JSON.stringify(url)}); true;`;
}
