"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestMagicLink } from "@/lib/auth";
import { acceptedCallbackUrl } from "@/lib/callback-url";

export async function signInAction(formData: FormData) {
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  const callbackUrl = acceptedCallbackUrl(String(formData.get("callbackUrl") ?? ""), origin);
  const result = await requestMagicLink({
    email: String(formData.get("email") ?? ""),
    callbackUrl,
    origin,
    headers: await headers(),
  });
  const back = callbackUrl === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`;
  const joiner = back.includes("?") ? "&" : "?";
  if (!result.ok) redirect(`${back}${joiner}error=validation`);
  redirect(`${back}${joiner}sent=1`);
}
