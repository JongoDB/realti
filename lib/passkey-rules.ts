// Small rules the browser's passkey screens share (docs/specs/sign-in-and-account.md § Sign in,
// § Passkey offer, § Account page › Passkeys). No browser APIs here, so they're tested directly.
import { authLimitCode, type AuthLimitCode } from "./native/sign-in-errors";

// An error as the passkey client hands it back: a WebAuthn error code from the browser, or the
// server's code and HTTP status.
export type PasskeyError = { code?: string; status?: number; retryAfter?: number };

// The person closed the browser's prompt (a NotAllowedError, which @simplewebauthn/browser passes
// through as ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY), another ceremony aborted this one, or there
// was no ceremony to finish (AUTH_CANCELLED, which the client also reports for an autofill the
// browser can't do).
const cancelled = new Set(["AUTH_CANCELLED", "ERROR_CEREMONY_ABORTED", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"]);

export function passkeyCancelled(error: PasskeyError) {
  return error.code !== undefined && cancelled.has(error.code);
}

// Adding one that this device already holds for the account: the browser says so in its own
// prompt (the registration lists the account's passkeys to exclude).
export function passkeyAlreadyAdded(error: PasskeyError) {
  return error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED";
}

// What a failed passkey sign-in says: nothing for a cancel, passkey_unknown for a passkey Realti
// doesn't have (removed here, or made for another host), and passkey_failed otherwise.
export function passkeyFailure(error: PasskeyError): "passkey_unknown" | "passkey_failed" | AuthLimitCode | null {
  if (passkeyCancelled(error)) return null;
  const limited = authLimitCode(error.code);
  if (limited) return limited;
  if (error.code === "PASSKEY_NOT_FOUND") return "passkey_unknown";
  return "passkey_failed";
}

// Better Auth's lastLoginMethod cookie. The plugin sets it by this name even when
// useSecureCookies gives Better Auth's own cookies the __Secure- prefix in production, and it
// isn't httpOnly, so the page can read it.
export const lastLoginMethodCookie = "better-auth.last_used_login_method";

export function lastLoginMethod(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq !== -1 && trimmed.slice(0, eq) === lastLoginMethodCookie) return trimmed.slice(eq + 1);
  }
  return null;
}

// The offer follows an email sign-in: the link or the code.
export function offerAfterSignIn(method: string | null) {
  return method === "magic-link" || method === "email-otp";
}

// localStorage["realti.passkeyOffer"]: "added" once the offer added a passkey, or the time "Not
// now" was chosen, in milliseconds.
export const passkeyOfferKey = "realti.passkeyOffer";
export const passkeyOfferAdded = "added";
const notNowMs = 30 * 24 * 60 * 60 * 1000;

export function offerDue(stored: string | null, now: number) {
  if (stored === passkeyOfferAdded) return false;
  const notNowAt = stored && /^\d+$/.test(stored) ? Number(stored) : null;
  return notNowAt === null || now - notNowAt >= notNowMs;
}
