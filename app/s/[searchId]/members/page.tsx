import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { signOutAction } from "@/app/actions/session";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { signOutLabel } from "@/lib/copy";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";
import { listMembers, listPendingInvites, roleLabel, shownName } from "@/lib/members";
import {
  inviteMemberAction,
  removeMemberAction,
  renameSearchAction,
  revokeInviteAction,
  setDisplayNameAction,
} from "./actions";

export const dynamic = "force-dynamic";

const inviteErrors = new Set(["validation", "role_cap", "invite_rate", "forbidden", "already_member"]);

export default async function MembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<{ error?: string; field?: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/members`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [search] = await getDb().select().from(searches).where(eq(searches.id, searchId));
  if (!search) notFound();
  const members = await listMembers(searchId);
  const pending = await listPendingInvites(searchId);
  const query = await searchParams;
  const me = members.find((member) => member.userId === session.user.id);
  const inviteError = query.field === "invite" && query.error && inviteErrors.has(query.error) ? query.error : null;

  return (
    <main className="legacy flex flex-col gap-6">
      <h1 data-guide="members">Members</h1>
      {access.role === "buyer" ? (
        <form action={renameSearchAction} className="sheet">
          <input type="hidden" name="searchId" value={searchId} />
          <div className="field">
            <label htmlFor="rename-search">Search name</label>
            <input id="rename-search" name="name" defaultValue={search.name} required />
          </div>
          {query.field === "rename" && query.error === "validation" ? <p className="error">validation</p> : null}
          <button className="min-h-11" type="submit">
            Rename
          </button>
        </form>
      ) : (
        <p className="font-display text-2xl">{search.name}</p>
      )}
      <ul className="people">
        {members.map((member) => {
          const label = shownName(member.name, member.email);
          return (
            <li key={member.userId} className="person">
              {label}
              {label === member.email ? "" : ` ${member.email}`} {roleLabel(member.role)}
              {access.role === "buyer" && member.role !== "buyer" ? (
                <form action={removeMemberAction}>
                  <input type="hidden" name="searchId" value={searchId} />
                  <input type="hidden" name="userId" value={member.userId} />
                  <button className="danger min-h-11" type="submit">
                    Remove
                  </button>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ul className="people">
        {pending.map((invite) => (
          <li key={invite.id} className="person">
            {invite.email} {roleLabel(invite.role)}
            {access.role === "buyer" ? (
              <form action={revokeInviteAction}>
                <input type="hidden" name="searchId" value={searchId} />
                <input type="hidden" name="invitationId" value={invite.id} />
                <button className="danger min-h-11" type="submit">
                  Revoke
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {access.role === "buyer" ? (
        <form action={inviteMemberAction} className="sheet">
          <input type="hidden" name="searchId" value={searchId} />
          <div className="field">
            <label htmlFor="invite-email">Email</label>
            <input id="invite-email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="field">
            <label htmlFor="invite-role">Role</label>
            <select id="invite-role" name="role" defaultValue="partner">
              <option value="partner">Partner</option>
              <option value="family">Family/friend</option>
              <option value="realtor">Realtor</option>
            </select>
          </div>
          {inviteError ? <p className="error">{inviteError}</p> : null}
          <button className="primary min-h-11" type="submit">
            Invite
          </button>
        </form>
      ) : null}
      <form action={setDisplayNameAction} className="flex flex-col gap-3">
        <input type="hidden" name="searchId" value={searchId} />
        <div className="field">
          <label htmlFor="display-name">Display name</label>
          <input id="display-name" name="name" autoComplete="name" defaultValue={me?.name?.trim() ?? ""} />
        </div>
        {query.field === "display" && query.error === "validation" ? <p className="error">validation</p> : null}
        <button className="min-h-11" type="submit">
          Save
        </button>
      </form>
      <p>{shownName(me?.name, me?.email ?? session.user.email)}</p>
      <form action={signOutAction}>
        <button className="min-h-11" type="submit">
          {signOutLabel}
        </button>
      </form>
    </main>
  );
}
