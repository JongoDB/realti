import { pageMessageSchema, type PageMessage } from '../../../lib/native/bridge';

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
    const parsed = pageMessageSchema.safeParse(JSON.parse(event.data));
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
