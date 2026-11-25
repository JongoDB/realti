export type AuthLimitCode = "auth_rate" | "email_rate" | "limit_unavailable";
export function authLimitCode(code: unknown): AuthLimitCode | null {
  return code === "auth_rate" || code === "email_rate" || code === "limit_unavailable" ? code : null;
}

export type SignInCodeError = "code_invalid" | "code_expired" | AuthLimitCode;

// Shared with the native client; null means fallbackErrorMessage.
export function signInCodeError(code: string | null | undefined): SignInCodeError | null {
  if (code === "INVALID_OTP") return "code_invalid";
  if (code === "OTP_EXPIRED" || code === "TOO_MANY_ATTEMPTS") return "code_expired";
  return authLimitCode(code);
}

const linkErrorCodes = ["code_invalid", "code_expired", "INVALID_TOKEN", "EXPIRED_TOKEN"] as const;
export type SignInLinkError = (typeof linkErrorCodes)[number] | "unknown";

export function signInLinkError(code: string | null | undefined): SignInLinkError {
  return linkErrorCodes.find(known => known === code) ?? "unknown";
}
