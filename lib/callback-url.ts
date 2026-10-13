const callbackPath = /^\/[A-Za-z0-9/_?.=&%-]*$/;
const encodedSeparator = /%(?:2f|5c)/i;

function callbackRulesHold(value: string, origin: string): boolean {
  if (!callbackPath.test(value) || encodedSeparator.test(value) || value.includes("\\")) return false;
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

export function isSafeCallbackUrl(value: string | null | undefined, origin: string): boolean {
  if (!value || !callbackRulesHold(value, origin)) return false;
  try {
    const decoded = decodeURIComponent(value);
    if (decoded !== value && !callbackRulesHold(decoded, origin)) return false;
    return true;
  } catch {
    return false;
  }
}

export function acceptedCallbackUrl(value: string | null | undefined, origin: string): string {
  if (isSafeCallbackUrl(value, origin) && value) return value;
  return "/";
}

// Where Better Auth sends a magic link that is expired, used, or unknown: back to sign in, with
// the same accepted callback so the next link still lands there. Better Auth decodes this value
// once more before it redirects, so the callback is encoded twice to arrive encoded once.
export function loginErrorCallback(acceptedCallback: string): string {
  if (acceptedCallback === "/") return "/login";
  return `/login?callbackUrl=${encodeURIComponent(encodeURIComponent(acceptedCallback))}`;
}
