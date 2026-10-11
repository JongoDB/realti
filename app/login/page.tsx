import { checkEmail } from "@/lib/copy";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { signInAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; sent?: string; error?: string }>;
}) {
  const params = await searchParams;
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  const callbackUrl = acceptedCallbackUrl(params.callbackUrl, origin);

  if (params.sent === "1") {
    return (
      <main>
        <h1>{checkEmail}</h1>
      </main>
    );
  }

  return (
    <main>
      <h1>Sign in</h1>
      <form action={signInAction} className="flex flex-col gap-3">
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        {params.error === "validation" ? <p>validation</p> : null}
        <button className="min-h-11" type="submit">
          Email me a sign-in link
        </button>
      </form>
    </main>
  );
}
