"use server";

import { getEnv } from "@/lib/env";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { endSession, getSession, requestMagicLink, signInWithCode, type SignInCodeError } from "@/lib/auth";
import { acceptInvite, loadInvite, normalizeInviteToken } from "@/lib/invites";
import { logEvent } from "@/lib/log";
import type { AuthLimitFailure } from "@/lib/auth-limits";

function invitePath(token: string) {
  const normalized = normalizeInviteToken(token);
  if (!normalized) return null;
  return `/invite/${normalized}`;
}

export async function signOutOfInviteAction(formData: FormData) {
  const path = invitePath(String(formData.get("token") ?? ""));
  await endSession();
  redirect(path ?? "/login");
}

export type SendInviteLinkResult = AuthLimitFailure | { ok: false; code: "validation" | "no_access" };

export async function sendInviteMagicLinkAction(formData: FormData): Promise<SendInviteLinkResult> {
  const token = String(formData.get("token") ?? "");
  const path = invitePath(token);
  if (!path) redirect("/login");
  const invite = await loadInvite(token);
  if (invite.state !== "open") redirect(path);
  const origin = getEnv().BETTER_AUTH_URL;
  const result = await requestMagicLink({
    email: invite.email,
    callbackUrl: path,
    origin,
    headers: await headers(),
  });
  if (!result.ok) return result;
  redirect(`${path}?sent=1`);
}

// The code from the invite's sign-in email (docs/specs/sign-in-and-account.md § Invite). The
// address is the invitation's, read from the token here and never taken from the form. Success
// comes back to the invite, where Accept shows; a closed invite goes back to say so.
export async function verifyInviteCodeAction(
  token: string,
  code: string,
): Promise<{ ok: false; code: SignInCodeError | null; retryAfter?: number }> {
  const path = invitePath(String(token));
  if (!path) redirect("/login");
  const invite = await loadInvite(String(token));
  if (invite.state !== "open") redirect(path);
  let result: Awaited<ReturnType<typeof signInWithCode>>;
  try {
    result = await signInWithCode({ email: invite.email, code: String(code), headers: await headers() });
  } catch (error) {
    await logEvent({ error, level: "error", msg: "invite sign-in code failed", event: "auth.code_failed" });
    return { ok: false, code: null };
  }
  if (!result.ok) return result;
  redirect(path);
}

export type AcceptResult = { ok: false; code: Exclude<Awaited<ReturnType<typeof acceptInvite>>, { ok: true }>["code"] };

// Accept. Success (or already being in the search) goes into the search; anything else comes back
// to the page as a code the page says in words.
export async function acceptInviteAction(_previous: AcceptResult | null, formData: FormData): Promise<AcceptResult> {
  const token = String(formData.get("token") ?? "");
  const path = invitePath(token);
  if (!path) return { ok: false, code: "invite_revoked" };
  const session = await getSession();
  const result = await acceptInvite(session?.user.id ?? null, token);
  if (result.ok) redirect(`/s/${result.searchId}`);
  return { ok: false, code: result.code };
}
