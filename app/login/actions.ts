"use server";

import { headers } from "next/headers";
import { requestMagicLink } from "@/lib/auth";
import { acceptedCallbackUrl } from "@/lib/callback-url";

export type SignInResult = { ok: true; email: string } | { ok: false; code: "validation"; email: string };

// Email me a sign-in link. Any valid address ends on "Check your email", whether or not a link was
// sent (docs/specs/shared-search.md § Auth and invites). A bad address keeps what was typed.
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
  if (!result.ok) return { ok: false, code: "validation", email: typed };
  return { ok: true, email: typed.trim().toLowerCase() };
}
