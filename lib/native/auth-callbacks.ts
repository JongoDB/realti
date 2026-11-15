import { getEnv } from "../env-runtime";
import { acceptedCallbackUrl, isSafeCallbackUrl, loginErrorCallback } from "../callback-url";

export function authOrigin() {
  return new URL(getEnv().BETTER_AUTH_URL).origin;
}

// Error redirects have a narrower allowlist than successful callbacks.
export function isSafeErrorCallback(value: unknown, origin: string): value is string {
  if (value === "/login" || value === "/api/native/sign-in/link-error") return true;
  if (typeof value !== "string" || !value.startsWith("/login?callbackUrl=")) return false;
  try {
    const callback = decodeURIComponent(new URL(value, origin).searchParams.get("callbackUrl") ?? "");
    return isSafeCallbackUrl(callback, origin) && value === loginErrorCallback(callback);
  } catch { return false; }
}

export function safeMagicLink(input: {
  token: string;
  callbackURL?: unknown;
  newUserCallbackURL?: unknown;
  errorCallbackURL?: unknown;
  appLink?: boolean;
}) {
  const origin = authOrigin();
  const link = new URL(input.appLink ? "/app/sign-in" : "/api/auth/magic-link/verify", origin);
  link.searchParams.set("token", input.token);
  if (!input.appLink) {
    link.searchParams.set("callbackURL", acceptedCallbackUrl(typeof input.callbackURL === "string" ? input.callbackURL : null, origin));
    if (typeof input.newUserCallbackURL === "string" && isSafeCallbackUrl(input.newUserCallbackURL, origin)) {
      link.searchParams.set("newUserCallbackURL", input.newUserCallbackURL);
    }
    if (isSafeErrorCallback(input.errorCallbackURL, origin)) link.searchParams.set("errorCallbackURL", input.errorCallbackURL);
  }
  return link.toString();
}
