"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import {
  addComment,
  addHouseholdNote,
  clearVote,
  deleteComment,
  deleteHouseholdNote,
  setVote,
  updateHouseholdNote,
} from "@/lib/homes/collaborate";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function routeOf(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  if (!idPattern.test(searchId) || !idPattern.test(homeId)) return null;
  return { searchId, homeId, back: `/s/${searchId}/homes/${homeId}` };
}

function textField(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : null;
}

async function actorId() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user.id;
}

function finish(result: { ok: true } | { ok: false; code: string }, back: string): never {
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${back}?error=${result.code}`);
  redirect(back);
}

export async function setVoteAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(
    await setVote(userId, route.searchId, route.homeId, {
      vote: textField(formData, "vote") ?? "",
      note: textField(formData, "note"),
    }),
    route.back,
  );
}

export async function clearVoteAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await clearVote(userId, route.searchId, route.homeId), route.back);
}

export async function addHouseholdNoteAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await addHouseholdNote(userId, route.searchId, route.homeId, textField(formData, "body")), route.back);
}

export async function updateHouseholdNoteAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const noteId = textField(formData, "noteId") ?? "";
  if (!idPattern.test(noteId)) notFound();
  const userId = await actorId();
  finish(
    await updateHouseholdNote(userId, route.searchId, route.homeId, noteId, textField(formData, "body")),
    route.back,
  );
}

export async function deleteHouseholdNoteAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const noteId = textField(formData, "noteId") ?? "";
  if (!idPattern.test(noteId)) notFound();
  const userId = await actorId();
  finish(await deleteHouseholdNote(userId, route.searchId, route.homeId, noteId), route.back);
}

export async function addCommentAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await addComment(userId, route.searchId, route.homeId, textField(formData, "body")), route.back);
}

export async function deleteCommentAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const commentId = textField(formData, "commentId") ?? "";
  if (!idPattern.test(commentId)) notFound();
  const userId = await actorId();
  finish(await deleteComment(userId, route.searchId, route.homeId, commentId), route.back);
}

export type QuickVoteResult =
  | { ok: true }
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "validation" };

// A vote from a home card, or null to clear it (Undo). It returns a result instead of
// redirecting, so the list can update optimistically and roll back with errorMessage(code).
// The vote note is left as it was.
export async function quickVoteAction(
  searchId: string,
  homeId: string,
  vote: "yes" | "maybe" | "no" | null,
): Promise<QuickVoteResult> {
  if (vote !== null && vote !== "yes" && vote !== "maybe" && vote !== "no") return { ok: false, code: "validation" };
  if (!idPattern.test(searchId) || !idPattern.test(homeId)) return { ok: false, code: "not_found" };
  const session = await getSession();
  if (!session) return { ok: false, code: "unauthenticated" };
  const result =
    vote === null
      ? await clearVote(session.user.id, searchId, homeId)
      : await setVote(session.user.id, searchId, homeId, { vote });
  if (!result.ok) return { ok: false, code: result.code };
  revalidatePath(`/s/${searchId}`);
  return { ok: true };
}
