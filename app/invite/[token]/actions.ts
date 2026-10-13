"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { endSession, getSession, requestMagicLink } from "@/lib/auth";
import { acceptInvite, loadInvite, normalizeInviteToken } from "@/lib/invites";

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

export async function sendInviteMagicLinkAction(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const path = invitePath(token);
  if (!path) redirect("/login");
  const invite = await loadInvite(token);
  if (invite.state !== "open") redirect(path);
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  await requestMagicLink({
    email: invite.email,
    callbackUrl: path,
    origin,
    headers: await headers(),
  });
  redirect(`${path}?sent=1`);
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
