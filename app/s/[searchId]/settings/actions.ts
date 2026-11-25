"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getSession, requestMagicLink } from "@/lib/auth";
import { headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { confirmWithCode } from "@/lib/account/passkeys";
import { scheduleSearchDeletion, undoSearchDeletion } from "@/lib/data-rights/deletion";
import type { ErrorCode } from "@/lib/errors";
import { leaveSearch, renameSearch } from "@/lib/members";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RenameResult = { ok: true } | { ok: false; code: ErrorCode; field?: "name"; name?: string };

// Rename search (docs/specs/ui-overhaul.md § People: rename moves to /s/<id>/settings).
export async function renameSearchAction(_previous: RenameResult | null, formData: FormData): Promise<RenameResult> {
  const searchId = String(formData.get("searchId") ?? "");
  const name = String(formData.get("name") ?? "");
  if (!idPattern.test(searchId)) return { ok: false, code: "not_found" };
  const session = await getSession();
  const result = await renameSearch(session?.user.id ?? null, searchId, name);
  if (!result.ok) {
    return result.code === "validation" ? { ok: false, code: "validation", field: "name", name } : { ok: false, code: result.code };
  }
  // The frame shows the name on every page in the search.
  revalidatePath(`/s/${searchId}`, "layout");
  return { ok: true };
}

// Identity always comes from the server session, never the confirmation payload.
export async function leaveSearchAction(searchId: string): Promise<{ ok: false; code: ErrorCode } | never> {
  const session = await getSession();
  const result = await leaveSearch(session?.user.id ?? null, searchId);
  if (!result.ok) return result;
  revalidatePath(`/s/${searchId}`, "layout");
  revalidatePath("/");
  redirect("/?left=1");
}

// Session identity and freshness never come from the confirmation payload.
export async function scheduleSearchDeletionAction(searchId: string, confirmation: string, mutationId: string) {
  const session = await getSession();
  const actor = session ? { userId: session.user.id, sessionCreatedAt: session.session.createdAt } : null;
  const result = await scheduleSearchDeletion(actor, searchId, confirmation, mutationId);
  if (result.ok) {
    revalidatePath(`/s/${searchId}`, "layout");
    revalidatePath("/");
  }
  return result;
}

export async function undoSearchDeletionAction(searchId: string) {
  const session = await getSession();
  const actor = session ? { userId: session.user.id, sessionCreatedAt: session.session.createdAt } : null;
  const result = await undoSearchDeletion(actor, searchId);
  if (result.ok) {
    revalidatePath(`/s/${searchId}`, "layout");
    revalidatePath("/");
  }
  return result;
}

export async function sendDeletionConfirmCodeAction(searchId: string): Promise<{ ok: true } | { ok: false; code: ErrorCode; retryAfter?: number }> {
  if (!idPattern.test(searchId)) return { ok: false as const, code: "not_found" };
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" };
  const result = await requestMagicLink({ email: session.user.email, callbackUrl: `/s/${searchId}/settings`, origin: getEnv().BETTER_AUTH_URL, headers: await headers(), errorToLogin: true });
  return result.ok ? { ok: true as const } : result;
}

export async function confirmDeletionCodeAction(searchId: string, code: string): Promise<{ ok: false; code: ErrorCode | null; retryAfter?: number }> {
  if (!idPattern.test(searchId)) return { ok: false as const, code: "not_found" };
  let result;
  try { result = await confirmWithCode(await headers(), typeof code === "string" ? code : ""); }
  catch { return { ok: false as const, code: null }; }
  if (!result.ok) return result;
  redirect(`/s/${searchId}/settings#delete-search`);
}
