const callbackPath = /^\/[A-Za-z0-9/_?.=&%-]*$/;

export function isSafeCallbackUrl(value: string | null | undefined, origin: string): boolean {
  if (!value || !callbackPath.test(value)) return false;
  try {
    const base = new URL(origin);
    const parsed = new URL(value, origin);
    if (parsed.origin !== base.origin) return false;
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return false;
    return true;
  } catch {
    return false;
  }
}

export function acceptedCallbackUrl(value: string | null | undefined, origin: string): string {
  if (isSafeCallbackUrl(value, origin) && value) return value;
  return "/";
}
