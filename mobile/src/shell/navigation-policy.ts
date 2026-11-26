import { safeCallbackPath } from './paths';
import { nativeRoute } from './routes';

export type NavigationDecision =
  | { kind: 'web' | 'refuse' }
  | { kind: 'sign-in'; to: string }
  | { kind: 'native'; path: string }
  | { kind: 'incoming' | 'browser' | 'system'; url: string };

export type NavigationRequest = {
  url: string;
  isTopFrame?: boolean;
  newWindow?: boolean;
  resource?: boolean;
  navigationType?: string;
};

export function navigationPolicy(request: NavigationRequest, origin: string): NavigationDecision {
  // WebView's navigation callbacks do not report image/fetch/upload subresources.
  if (request.resource) return { kind: 'web' };
  let url: URL;
  try { url = new URL(request.url); } catch { return { kind: 'refuse' }; }
  if (url.username || url.password) return { kind: 'refuse' };
  const top = request.newWindow || request.isTopFrame !== false;
  if (!top && url.origin !== origin) return { kind: 'refuse' };
  if (['mailto:', 'tel:', 'sms:'].includes(url.protocol)) return { kind: 'system', url: request.url };
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'refuse' };
  if (url.origin !== origin) return { kind: 'browser', url: url.href };
  if (top && url.pathname === '/login') {
    return { kind: 'sign-in', to: safeCallbackPath(url.searchParams.get('callbackUrl'), origin) };
  }
  if (url.pathname === '/app/sign-in') return { kind: 'incoming', url: url.href };
  const native = top ? nativeRoute(request.url, origin) : null;
  if (native) return { kind: 'native', path: native.path };
  return { kind: 'web' };
}
