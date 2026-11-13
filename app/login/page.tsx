import { getEnv } from "@/lib/env";
import type { Metadata } from "next";
import { AuthShell } from "@/components/realti/auth-shell";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { signInCopy } from "@/lib/copy/rest";
import { SignInForm } from "./sign-in-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in · Realti" };

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// The desktop panel: the mockups' farmhouse drawing (docs/mockups/assets) and one line on what
// Realti is for.
function SignInArt() {
  return (
    <div className="relative h-full min-h-[560px] overflow-hidden rounded-card bg-[#d7e3e7]">
      {/* A static drawing from public/, so a plain img. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/illustrations/house-farmhouse.svg" alt="" className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-x-6 bottom-6 rounded-card bg-surface/95 p-5 shadow-float">
        <p className="font-display text-[22px] leading-tight font-bold tracking-[-0.02em] text-ink">{signInCopy.art.title}</p>
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted">{signInCopy.art.body}</p>
      </div>
    </div>
  );
}

// Sign in (docs/specs/ui-overhaul.md § Sign in, check email). Better Auth sends an expired or used
// link back here with ?error=, which shows as a sentence, never as the code.
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const origin = getEnv().BETTER_AUTH_URL;
  const callbackUrl = acceptedCallbackUrl(one(params.callbackUrl), origin);
  return (
    <AuthShell art={<SignInArt />}>
      <SignInForm callbackUrl={callbackUrl} linkError={signInCopy.linkError(one(params.error))} />
    </AuthShell>
  );
}
