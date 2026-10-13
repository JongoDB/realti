import { AppHeader } from "@/components/realti/app-header";
import { DesktopNav } from "@/components/realti/desktop-nav";
import { TabBar } from "@/components/realti/tab-bar";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { getSearchName, listActiveMemberships } from "@/lib/members";
import { countSentIntents } from "@/lib/searches/counts";

export default async function SearchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ searchId: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  const access = session ? await requireMember(session.user.id, searchId) : null;
  // Without a session or a membership the page itself redirects or 404s; render it bare.
  if (!session || !access?.ok) return <div className="min-h-dvh">{children}</div>;

  const role = access.role;
  const offers = role !== "family";
  const [searchName, offersBadge, activeMemberships] = await Promise.all([
    getSearchName(searchId),
    role === "realtor" ? countSentIntents(searchId) : undefined,
    listActiveMemberships(session.user.id),
  ]);
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  const allSearches = activeMemberships.length > 1;

  return (
    <div className="min-h-dvh">
      <DesktopNav
        searchId={searchId}
        searchName={searchName}
        offers={offers}
        offersBadge={offersBadge}
        user={user}
        allSearches={allSearches}
        className="hidden lg:block"
      />
      <AppHeader user={user} searchId={searchId} allSearches={allSearches} className="lg:hidden" />
      <div className="pb-[calc(84px+env(safe-area-inset-bottom))] lg:pb-0">{children}</div>
      <TabBar searchId={searchId} offers={offers} offersBadge={offersBadge} className="lg:hidden" />
    </div>
  );
}
