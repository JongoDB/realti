"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { saveBrief } from "@/lib/brief/commands";
import type { BuyerBrief } from "@/lib/brief/model";
import { parseBrief } from "@/lib/brief/parse";
import type { ErrorCode } from "@/lib/errors";

const searchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function criteriaPath(searchId: string) {
  if (!searchIdPattern.test(searchId)) return null;
  return `/s/${searchId}/criteria`;
}

export type SaveBriefState =
  | { status: "idle" }
  | { status: "saved"; brief: BuyerBrief; at: number }
  | { status: "error"; code: ErrorCode; at: number };

function readBriefJson(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// The brief editor's Save brief (docs/specs/ui-overhaul.md § Forms, feedback, and errors). The form
// sends the whole brief as JSON in its stored shape; saveBrief parses it exactly as before. The
// result goes back to the form through useActionState, so a refusal keeps every change on screen.
export async function saveBriefAction(_previous: SaveBriefState, formData: FormData): Promise<SaveBriefState> {
  const at = Date.now();
  const searchId = String(formData.get("searchId") ?? "");
  if (!criteriaPath(searchId)) return { status: "error", code: "not_found", at };
  const session = await getSession();
  if (!session) return { status: "error", code: "unauthenticated", at };
  const input = readBriefJson(formData.get("brief"));
  const result = await saveBrief(session.user.id, searchId, input);
  if (!result.ok) return { status: "error", code: result.code, at };
  const parsed = parseBrief(input);
  if (!parsed.ok) return { status: "error", code: "validation", at };
  revalidatePath(`/s/${searchId}`, "layout");
  return { status: "saved", brief: parsed.brief, at };
}
