"use server";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { createSearch } from "@/lib/searches/create-search";

export async function createSearchAction(formData: FormData) {
  const session = await getSession();
  const result = await createSearch(session?.user.id ?? null, String(formData.get("name") ?? ""));
  if (!result.ok) redirect(`/?error=${result.code}`);
  redirect(`/s/${result.searchId}`);
}
