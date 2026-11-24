// Mirrors lib/callback-url.ts without importing outside the native allowlist.
// Keep the native graph free of the server's auth and database modules.
export function safeCallbackPath(value: string | null | undefined, origin: string): string {
  const valid = (path: string) => {
    if (!/^\/[A-Za-z0-9/_?.=&%-]*$/.test(path) || /%(?:2f|5c)/i.test(path) || path.includes('\\')) return false;
    try {
      const parsed = new URL(path, origin);
      return parsed.origin === new URL(origin).origin && !parsed.pathname.startsWith('//');
    } catch { return false; }
  };
  if (!value || !valid(value)) return '/';
  try {
    const decoded = decodeURIComponent(value);
    return decoded === value || valid(decoded) ? value : '/';
  } catch { return '/'; }
}
