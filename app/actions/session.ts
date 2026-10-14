"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { endSession } from "@/lib/auth";
import { sessionCookieName, sessionCookieSecure } from "@/lib/session-cookie";

export async function signOutAction() {
  await endSession();
  // endSession signs out through Better Auth's API. nextCookies() passes its cookie deletions on
  // when that call succeeds, but endSession swallows a failed one, so the session cookie is
  // deleted here either way. Deleting it also makes Next drop its client router cache, so Back
  // can't bring the signed-in pages back. A __Secure- cookie is only cleared by a Set-Cookie that
  // is Secure too.
  (await cookies()).delete({ name: sessionCookieName, path: "/", secure: sessionCookieSecure });
  redirect("/login");
}
