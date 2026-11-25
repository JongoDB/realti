"use server";

import { getEnv } from "@/lib/env";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestMagicLink, signInWithCode, type SignInCodeError } from "@/lib/auth";
import type { AuthLimitFailure } from "@/lib/auth-limits";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { logEvent } from "@/lib/log";

export type SignInResult = { ok: true; email: string } | { ok: false; code: "validation" | "no_access" | AuthLimitFailure["code"]; email: string; retryAfter?: number };

// Refusals retain the typed address on the initiating form (docs/specs/ci-hardening.md RLT-30).
export async function signInAction(_previous: SignInResult | null, formData: FormData): Promise<SignInResult> {
  const origin = getEnv().BETTER_AUTH_URL;
  const typed = String(formData.get("email") ?? "");
  const callbackUrl = acceptedCallbackUrl(String(formData.get("callbackUrl") ?? ""), origin);
  const result = await requestMagicLink({
    email: typed,
    callbackUrl,
    origin,
    headers: await headers(),
    errorToLogin: true,
  });
  if (!result.ok) return { ...result, email: typed };
  return { ok: true, email: typed.trim().toLowerCase() };
}

// null is a failure that isn't the code's fault; the form shows the generic sentence for it.
export type CodeResult = { ok: false; code: SignInCodeError | null; retryAfter?: number };

// Sign in with the code from the email, on this device (docs/specs/sign-in-and-account.md
// § Entering the code). Success goes to the accepted callback with the session cookie set; a
// wrong or used-up code comes back to the form, which keeps what was typed.
export async function verifySignInCodeAction(email: string, code: string, callbackUrl: string): Promise<CodeResult> {
  const origin = getEnv().BETTER_AUTH_URL;
  let result: Awaited<ReturnType<typeof signInWithCode>>;
  try {
    result = await signInWithCode({ email: String(email), code: String(code), headers: await headers() });
  } catch (error) {
    await logEvent({ error, level: "error", msg: "sign-in code failed", event: "auth.code_failed" });
    return { ok: false, code: null };
  }
  if (!result.ok) return result;
  redirect(acceptedCallbackUrl(typeof callbackUrl === "string" ? callbackUrl : null, origin));
}
