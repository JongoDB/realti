// Shared with the app; keep this module free of server and framework imports.
export function nativeShellInfo(userAgent: string | null | undefined): { version: string; build: string } | null {
  const match = /(?:^|\s)RealtiApp\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?) \((\d+)(?:;[^)]*)?\)(?=\s|$)/.exec(userAgent ?? "");
  return match ? { version: match[1], build: match[2] } : null;
}

export function isNativeShell(userAgent: string | null | undefined): boolean {
  return nativeShellInfo(userAgent) !== null;
}

// The native homes list uses the same phone navigation when an older v1 omits nav.
export { searchNavItems } from '../search-nav';
