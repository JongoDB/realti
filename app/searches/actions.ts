"use server";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import type { ErrorCode } from "@/lib/errors";
import { createSearch } from "@/lib/searches/create-search";

export type CreateSearchResult = { ok: false; code: ErrorCode; name: string };

// Create search. Success goes into the new search; an error comes back with the name as typed.
export async function createSearchAction(
  _previous: CreateSearchResult | null,
  formData: FormData,
): Promise<CreateSearchResult> {
  const name = String(formData.get("name") ?? "");
  const session = await getSession();
  const result = await createSearch(session?.user.id ?? null, name);
  if (!result.ok) return { ok: false, code: result.code, name };
  redirect(`/s/${result.searchId}`);
}
