"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import type { ErrorCode } from "@/lib/errors";
import { renameSearch } from "@/lib/members";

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
