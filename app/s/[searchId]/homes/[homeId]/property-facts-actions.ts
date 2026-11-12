"use server";

import { getSession } from "@/lib/auth";
import { readHomeFacts } from "@/lib/property-facts/read";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Poll committed facts only. Refreshing the page owns scheduling and repair.
export async function readPropertyFactsAction(searchId: string, homeId: string) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" };
  if (typeof searchId !== "string" || typeof homeId !== "string" || !idPattern.test(searchId) || !idPattern.test(homeId)) {
    return { ok: false as const, code: "not_found" };
  }
  // Keep unresolved rows labeled Checking for this finite polling window, even if the
  // detail callback was interrupted before its first claim. This option only labels reads.
  return readHomeFacts(session.user.id, searchId, homeId, { scheduled: true });
}
