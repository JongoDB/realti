"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestMagicLink, signInWithCode, type SignInCodeError } from "@/lib/auth";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { logEvent } from "@/lib/log";

export type SignInResult = { ok: true; email: string } | { ok: false; code: "validation" | "no_access"; email: string };

// Email me a sign-in link. A valid address ends on "Check your email", whether or not the cap let a
// link go out, unless the allowlist keeps it out: then it says no_access
// (docs/specs/sign-in-and-account.md § Sign in). A bad or refused address keeps what was typed.
export async function signInAction(_previous: SignInResult | null, formData: FormData): Promise<SignInResult> {
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  const typed = String(formData.get("email") ?? "");
  const callbackUrl = acceptedCallbackUrl(String(formData.get("callbackUrl") ?? ""), origin);
  const result = await requestMagicLink({
    email: typed,
    callbackUrl,
    origin,
    headers: await headers(),
    errorToLogin: true,
  });
  if (!result.ok) return { ok: false, code: result.code, email: typed };
  return { ok: true, email: typed.trim().toLowerCase() };
}

// null is a failure that isn't the code's fault; the form shows the generic sentence for it.
export type CodeResult = { ok: false; code: SignInCodeError | null };

// Sign in with the code from the email, on this device (docs/specs/sign-in-and-account.md
// § Entering the code). Success goes to the accepted callback with the session cookie set; a
// wrong or used-up code comes back to the form, which keeps what was typed.
export async function verifySignInCodeAction(email: string, code: string, callbackUrl: string): Promise<CodeResult> {
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  let result: Awaited<ReturnType<typeof signInWithCode>>;
  try {
    result = await signInWithCode({ email: String(email), code: String(code), headers: await headers() });
  } catch {
    logEvent({ level: "error", msg: "sign-in code failed", event: "auth.code_failed" });
    return { ok: false, code: null };
  }
  if (!result.ok) return result;
  redirect(acceptedCallbackUrl(typeof callbackUrl === "string" ? callbackUrl : null, origin));
}
