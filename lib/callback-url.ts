import { isSafeCallbackPath, safeCallbackPath } from "./native/callback-path";

export function isSafeCallbackUrl(value: string | null | undefined, origin: string): boolean {
  return isSafeCallbackPath(value, origin);
}

export function acceptedCallbackUrl(value: string | null | undefined, origin: string): string {
  return safeCallbackPath(value, origin);
}

// Where Better Auth sends a magic link that is expired, used, or unknown: back to sign in, with
// the same accepted callback so the next link still lands there. Better Auth decodes this value
// once more before it redirects, so the callback is encoded twice to arrive encoded once.
export function loginErrorCallback(acceptedCallback: string): string {
  if (acceptedCallback === "/") return "/login";
  return `/login?callbackUrl=${encodeURIComponent(encodeURIComponent(acceptedCallback))}`;
}
