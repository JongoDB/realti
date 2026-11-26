import { getSearchDeletionStatus } from "@/lib/data-rights/deletion";
import { SearchDeletionNotice } from "@/components/realti/search-deletion-notice";
import {
  getRenderSession,
  getRenderSearchName,
  listRenderSearchSwitcher,
  listRenderMembers,
} from "@/lib/request-reads";
import { headers } from "next/headers";
import { isNativeShell } from "@/lib/native/shell";
import { PasskeyOffer } from "@/components/realti/passkey-offer";
import { SearchChrome } from "@/components/realti/search-chrome";
import { isFreshSession } from "@/lib/auth";
import { readRenderMemberState, requireRenderMember } from "@/lib/authz";
import { countSentIntents } from "@/lib/searches/counts";
import { redirectsHome } from "@/lib/searches/switcher";
import { personName } from "@/lib/names";

export default async function SearchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ searchId: string }>;
}) {
  const { searchId } = await params;
  const session = await getRenderSession();
  const member = session ? await readRenderMemberState(session.user.id, searchId) : undefined;
  // Share the request's membership/fence snapshot with ordinary authorization.
  // An absent root still needs the requester's post-erasure recovery lookup.
  const status = session && (!member || member.deletionRequestId !== null)
    ? await getSearchDeletionStatus(session.user.id, searchId) : null;
  if (session && status) return <SearchDeletionNotice searchId={searchId} status={status} user={session.user} fresh={isFreshSession(session.session.createdAt)} />;
  const access = session ? await requireRenderMember(session.user.id, searchId) : null;
  // Current search pages require membership; no production Deal-only work route exists.
  // ROOM must add generic unavailable work at its participant-scoped route boundary.
  // Without a session or a membership the page itself redirects or 404s; render it bare.
  if (!session || !access?.ok) return <div className="min-h-dvh">{children}</div>;

  const shell = isNativeShell((await headers()).get("user-agent"));
  const role = access.role;
  const offers = role !== "family";
  const [searchName, offersBadge, switcher, members] = await Promise.all([
    getRenderSearchName(searchId),
    role === "realtor" ? countSentIntents(searchId) : undefined,
    listRenderSearchSwitcher(session.user.id),
    listRenderMembers(searchId),
  ]);
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  // "/" sends an owner with no other active membership straight to their search (app/page.tsx),
  // so All searches would loop for them. Everyone else gets the list there.
  const allSearches = !redirectsHome(switcher.rows);

  return (
    <>
      <SearchChrome
        shell={shell}
        searchId={searchId}
        searchName={searchName}
        offers={offers}
        offersBadge={offersBadge}
        user={user}
        allSearches={allSearches}
        switcher={switcher}
        people={members.slice(0, 3).map(member => ({ id: member.userId, name: personName(member) }))}
      >
        {children}
      </SearchChrome>
      {/* Mounted here once for every /s page, so it stays put across their navigations. */}
      {!shell && <PasskeyOffer fresh={isFreshSession(session.session.createdAt)} />}
    </>
  );
}
