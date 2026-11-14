// Shared with the app; keep this module free of server and framework imports.
export function isNativeShell(userAgent: string | null | undefined): boolean {
  return /(?:^|\s)RealtiApp\/\d+\.\d+\.\d+ \(\d+(?:;[^)]*)?\)(?=\s|$)/.test(userAgent ?? "");
}
