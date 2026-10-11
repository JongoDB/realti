"use server";

import { notFound, redirect } from "next/navigation";
import { endSession, getSession } from "@/lib/auth";
import { inviteMember, revokeInvite } from "@/lib/invites";
import { removeMember, renameSearch, setDisplayName } from "@/lib/members";

const searchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function membersPath(searchId: string) {
  if (!searchIdPattern.test(searchId)) return null;
  return `/s/${searchId}/members`;
}

export async function renameSearchAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = membersPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await renameSearch(session?.user.id ?? null, searchId, String(formData.get("name") ?? ""));
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}&field=rename`);
  redirect(path);
}

export async function inviteMemberAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = membersPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await inviteMember(
    session?.user.id ?? null,
    searchId,
    String(formData.get("email") ?? ""),
    String(formData.get("role") ?? ""),
  );
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}&field=invite`);
  if ("code" in result) redirect(`${path}?error=${result.code}&field=invite`);
  redirect(path);
}

export async function revokeInviteAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = membersPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await revokeInvite(session?.user.id ?? null, searchId, String(formData.get("invitationId") ?? ""));
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}`);
  redirect(path);
}

export async function removeMemberAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = membersPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await removeMember(session?.user.id ?? null, searchId, String(formData.get("userId") ?? ""));
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}`);
  redirect(path);
}

export async function setDisplayNameAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = membersPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await setDisplayName(session?.user.id ?? null, String(formData.get("name") ?? ""));
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok) redirect(`${path}?error=${result.code}&field=display`);
  redirect(path);
}

export async function signOutAction() {
  await endSession();
  redirect("/login");
}
