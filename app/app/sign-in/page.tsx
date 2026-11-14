import type { Metadata } from "next";
import { AuthShell } from "@/components/realti/auth-shell";
import { nativeSignInCopy } from "@/lib/copy/native";

export const metadata: Metadata = { title: "Sign in · Realti", robots: { index: false, follow: false } };

export default async function AppSignIn({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const query = new URLSearchParams({ token, callbackURL: "/", errorCallbackURL: "/login" });
  return (
    <AuthShell>
      <h1 className="font-display text-2xl font-bold">{nativeSignInCopy.title}</h1>
      <p className="mt-3 text-muted">{nativeSignInCopy.body}</p>
      <a className="mt-6 inline-block text-brand underline" href={`/api/auth/magic-link/verify?${query}`}>{nativeSignInCopy.browser}</a>
    </AuthShell>
  );
}
