"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import type { ErrorCode } from "@/lib/errors";
import { inviteMember, revokeInvite } from "@/lib/invites";
import { listPendingInvites, removeMember, setDisplayName } from "@/lib/members";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Fail = { ok: false; code: ErrorCode };

export type InviteResult =
  | { ok: true; invitationId: string; email: string; emailDelivered: boolean }
  // The form shows the message under its field and keeps what was typed.
  | { ok: false; code: ErrorCode; field?: "email" | "role"; email?: string; role?: string };

export type DisplayNameResult = { ok: true } | { ok: false; code: ErrorCode; field?: "name"; name?: string };

function text(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

async function actor() {
  const session = await getSession();
  return session?.user.id ?? null;
}

// The roster and the pending invites.
function refresh(searchId: string) {
  revalidatePath(`/s/${searchId}/members`);
}

async function invite(searchId: string, email: string, role: string): Promise<InviteResult> {
  if (!idPattern.test(searchId)) return { ok: false, code: "not_found" };
  const result = await inviteMember(await actor(), searchId, email, role);
  if (!result.ok) {
    const field = result.code === "validation" ? "email" : result.code === "role_cap" ? "role" : undefined;
    return { ok: false, code: result.code, ...(field ? { field } : {}), email, role };
  }
  // Already in the search: nothing was sent, and the form says so under the email.
  if (!("invitationId" in result) || typeof result.invitationId !== "string") {
    return { ok: false, code: "already_member", field: "email", email, role };
  }
  refresh(searchId);
  return {
    ok: true,
    invitationId: result.invitationId,
    email: email.trim().toLowerCase(),
    emailDelivered: result.emailDelivered,
  };
}

// The invite sheet's Send invite (docs/specs/ui-overhaul.md § People).
export async function inviteAction(_previous: InviteResult | null, formData: FormData): Promise<InviteResult> {
  return invite(text(formData, "searchId"), text(formData, "email"), text(formData, "role"));
}

// There is no resend command: a retry is another invite to the same address and role, which
// replaces the pending link (docs/specs/shared-search.md § Auth and invites, rule 7).
export async function resendInviteAction(searchId: string, invitationId: string): Promise<InviteResult> {
  if (!idPattern.test(searchId) || !idPattern.test(invitationId)) return { ok: false, code: "not_found" };
  const access = await requireMember(await actor(), searchId, ["buyer"]);
  if (!access.ok) return { ok: false, code: access.code };
  const pending = (await listPendingInvites(searchId)).find((row) => row.id === invitationId);
  if (!pending) return { ok: false, code: "not_found" };
  return invite(searchId, pending.email, pending.role);
}

export async function revokeInviteAction(searchId: string, invitationId: string): Promise<{ ok: true } | Fail> {
  if (!idPattern.test(searchId)) return { ok: false, code: "not_found" };
  const result = await revokeInvite(await actor(), searchId, invitationId);
  if (!result.ok) return { ok: false, code: result.code };
  refresh(searchId);
  return { ok: true };
}

export async function removeMemberAction(searchId: string, userId: string): Promise<{ ok: true } | Fail> {
  if (!idPattern.test(searchId)) return { ok: false, code: "not_found" };
  const result = await removeMember(await actor(), searchId, userId);
  if (!result.ok) return { ok: false, code: result.code };
  refresh(searchId);
  return { ok: true };
}

// Your profile's Save name. The name shows across the search, so refresh all of it.
export async function setDisplayNameAction(
  _previous: DisplayNameResult | null,
  formData: FormData,
): Promise<DisplayNameResult> {
  const searchId = text(formData, "searchId");
  const name = text(formData, "name");
  const result = await setDisplayName(await actor(), name);
  if (!result.ok) {
    return result.code === "validation"
      ? { ok: false, code: "validation", field: "name", name }
      : { ok: false, code: result.code };
  }
  if (idPattern.test(searchId)) revalidatePath(`/s/${searchId}`, "layout");
  return { ok: true };
}
