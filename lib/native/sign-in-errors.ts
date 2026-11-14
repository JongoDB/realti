export type SignInCodeError = "code_invalid" | "code_expired";

// Shared with the native client; null means fallbackErrorMessage.
export function signInCodeError(code: string | null | undefined): SignInCodeError | null {
  if (code === "INVALID_OTP") return "code_invalid";
  if (code === "OTP_EXPIRED" || code === "TOO_MANY_ATTEMPTS") return "code_expired";
  return null;
}
