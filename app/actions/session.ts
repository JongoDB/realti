"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { endSession } from "@/lib/auth";
import { sessionCookieName, sessionCookieSecure } from "@/lib/session-cookie";

export async function signOutAction() {
  await endSession();
  // endSession signs out through Better Auth's API, which can't set the response's cookies,
  // so the browser would keep a dead session cookie. Deleting it here also makes Next drop its
  // client router cache, so Back can't bring the signed-in pages back. A __Secure- cookie is
  // only cleared by a Set-Cookie that is Secure too.
  (await cookies()).delete({ name: sessionCookieName, path: "/", secure: sessionCookieSecure });
  redirect("/login");
}
