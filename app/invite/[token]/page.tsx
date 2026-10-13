import { checkEmail, signOutLabel } from "@/lib/copy";
import { getSession } from "@/lib/auth";
import { loadInvite, normalizeInviteToken } from "@/lib/invites";
import { roleLabel } from "@/lib/members";
import { acceptInviteAction, sendInviteMagicLinkAction, signOutOfInviteAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ sent?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const invite = await loadInvite(token);
  if (invite.state === "invite_revoked") {
    return (
      <main className="legacy">
        <h1>invite_revoked</h1>
      </main>
    );
  }
  if (invite.state === "invite_expired") {
    return (
      <main className="legacy">
        <h1>invite_expired</h1>
      </main>
    );
  }

  const normalized = normalizeInviteToken(token) ?? "";
  const session = await getSession();
  const sessionEmail = session?.user.email?.toLowerCase() ?? null;
  if (query.sent === "1" && !session) {
    return (
      <main className="legacy flex flex-col gap-4">
        <p className="mark">Realti</p>
        <h1>{checkEmail}</h1>
        <p>{invite.email}</p>
        <p>The link expires in 15 minutes. Open the newest message.</p>
        <a href={`/invite/${encodeURIComponent(token)}`}>Request another link</a>
      </main>
    );
  }

  return (
    <main className="legacy flex flex-col gap-4">
      <p className="mark">Realti</p>
      <h1>{invite.searchName}</h1>
      <p>{roleLabel(invite.role)}</p>
      <p>{invite.email}</p>
      <p>{invite.expiresAt.toISOString()}</p>
      {session && sessionEmail !== invite.email ? (
        <>
          <p>{session.user.email}</p>
          <form action={signOutOfInviteAction}>
            <input type="hidden" name="token" value={normalized} />
            <button className="min-h-11" type="submit">
              {signOutLabel}
            </button>
          </form>
        </>
      ) : null}
      {session && sessionEmail === invite.email ? (
        <form action={acceptInviteAction}>
          <input type="hidden" name="token" value={normalized} />
          <button className="primary min-h-11" type="submit">
            Accept
          </button>
        </form>
      ) : null}
      {!session ? (
        <form action={sendInviteMagicLinkAction} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={normalized} />
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" defaultValue={invite.email} readOnly />
          </div>
          <button className="primary min-h-11" type="submit">
            Email me a sign-in link
          </button>
        </form>
      ) : null}
    </main>
  );
}
