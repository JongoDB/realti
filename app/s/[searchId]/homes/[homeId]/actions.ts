"use server";

import { after } from "next/server";
import { homeRemovalAfter } from "@/lib/photos/remove-home-files";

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
  type VoteValue,
} from "@/lib/homes/collaborate";
import { deleteHome } from "@/lib/homes/commands";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";
import { deletePhoto } from "@/lib/photos/complete";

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

// The home page's own actions (docs/specs/ui-overhaul.md § Forms, feedback, and errors). Each one
// returns a result instead of redirecting with ?error=, so the form keeps what was typed and shows
// errorMessage(code) under the field. The redirecting actions above stay for other callers.

export type DetailResult = { ok: true } | { ok: false; code: string; field?: string };

// useActionState's state: null until the form is first sent.
export type DetailFormState = DetailResult | null;

function idsOf(searchId: string, homeId: string) {
  return idPattern.test(searchId) && idPattern.test(homeId);
}

function formIds(formData: FormData) {
  const searchId = textField(formData, "searchId") ?? "";
  const homeId = textField(formData, "homeId") ?? "";
  return idsOf(searchId, homeId) ? { searchId, homeId } : null;
}

async function viewerId() {
  const session = await getSession();
  return session?.user.id ?? null;
}

// The page and the list both show votes, comment counts, and the home itself.
function refreshHome(searchId: string, homeId: string) {
  invalidateHomeDetail(searchId, homeId);
}

function settle(
  result: { ok: true } | { ok: false; code: string },
  ids: { searchId: string; homeId: string },
  field?: string,
): DetailResult {
  if (!result.ok) {
    // Only an input problem belongs under the field; the rest are about the page.
    const fieldCode = result.code === "validation" || result.code === "comment_rate";
    return field && fieldCode ? { ok: false, code: result.code, field } : { ok: false, code: result.code };
  }
  refreshHome(ids.searchId, ids.homeId);
  return { ok: true };
}

// The vote bar and decision panel: a vote, or null to clear it. Undo after Clear vote passes the
// note back too; otherwise the note is left as it was.
export async function castVoteAction(
  searchId: string,
  homeId: string,
  vote: VoteValue | null,
  note?: string | null,
): Promise<DetailResult> {
  if (vote !== null && vote !== "yes" && vote !== "maybe" && vote !== "no") return { ok: false, code: "validation" };
  if (!idsOf(searchId, homeId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  const result =
    vote === null
      ? await clearVote(userId, searchId, homeId)
      : await setVote(userId, searchId, homeId, note === undefined ? { vote } : { vote, note });
  return settle(result, { searchId, homeId });
}

// The vote note sheet: the note, saved with the vote the viewer has.
export async function saveVoteNoteAction(_state: DetailFormState, formData: FormData): Promise<DetailFormState> {
  const ids = formIds(formData);
  if (!ids) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  const result = await setVote(userId, ids.searchId, ids.homeId, {
    vote: textField(formData, "vote") ?? "",
    note: textField(formData, "note"),
  });
  return settle(result, ids, "note");
}

export async function postCommentAction(_state: DetailFormState, formData: FormData): Promise<DetailFormState> {
  const ids = formIds(formData);
  if (!ids) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(await addComment(userId, ids.searchId, ids.homeId, textField(formData, "body")), ids, "body");
}

export async function postHouseholdNoteAction(_state: DetailFormState, formData: FormData): Promise<DetailFormState> {
  const ids = formIds(formData);
  if (!ids) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(await addHouseholdNote(userId, ids.searchId, ids.homeId, textField(formData, "body")), ids, "body");
}

export async function editHouseholdNoteAction(_state: DetailFormState, formData: FormData): Promise<DetailFormState> {
  const ids = formIds(formData);
  const noteId = textField(formData, "noteId") ?? "";
  if (!ids || !idPattern.test(noteId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(
    await updateHouseholdNote(userId, ids.searchId, ids.homeId, noteId, textField(formData, "body")),
    ids,
    "body",
  );
}

export async function removeCommentAction(searchId: string, homeId: string, commentId: string): Promise<DetailResult> {
  if (!idsOf(searchId, homeId) || !idPattern.test(commentId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(await deleteComment(userId, searchId, homeId, commentId), { searchId, homeId });
}

export async function removeHouseholdNoteAction(searchId: string, homeId: string, noteId: string): Promise<DetailResult> {
  if (!idsOf(searchId, homeId) || !idPattern.test(noteId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(await deleteHouseholdNote(userId, searchId, homeId, noteId), { searchId, homeId });
}

// Remove this home, behind the confirm dialog. The page then goes back to the list itself.
export async function removeHomeAction(searchId: string, homeId: string): Promise<DetailResult> {
  const cleanupAfter = homeRemovalAfter(after);
  if (!idsOf(searchId, homeId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  const result = await deleteHome(userId, searchId, homeId, cleanupAfter);
  if (!result.ok) return { ok: false, code: result.code };
  revalidatePath(`/s/${searchId}`);
  return { ok: true };
}

export async function removePhotoAction(searchId: string, homeId: string, photoId: string): Promise<DetailResult> {
  if (!idsOf(searchId, homeId) || !idPattern.test(photoId)) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  return settle(await deletePhoto(userId, searchId, homeId, photoId), { searchId, homeId });
}
