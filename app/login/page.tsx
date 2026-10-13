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
      <main className="legacy flex flex-col gap-4">
        <p className="mark">Realti</p>
        <h1>{checkEmail}</h1>
        <p>The link expires in 15 minutes. Open the newest message.</p>
        <a className="action" href="/login">
          Use a different email
        </a>
      </main>
    );
  }

  return (
    <main className="legacy flex flex-col gap-4">
      <p className="mark">Realti</p>
      <h1>Sign in</h1>
      <p className="lede">A link comes to your inbox. There is no password.</p>
      <form action={signInAction} className="sheet flex flex-col gap-3">
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            required
          />
        </div>
        {params.error === "validation" ? <p className="error">validation</p> : null}
        <button className="primary min-h-11" type="submit">
          Email me a sign-in link
        </button>
      </form>
    </main>
  );
}
