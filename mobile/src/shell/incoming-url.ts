import { safeCallbackPath } from './paths';

export function incomingPath(value: string, origin: string): string {
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password) return '/';
    const path = `${url.pathname}${url.search}${url.hash}`;
    if (!/^\/(?:app|s|invite)\//.test(url.pathname)) return '/';
    return safeCallbackPath(path, origin);
  } catch { return '/'; }
}
