import { PasskeyOffer } from "@/components/realti/passkey-offer";
import { SearchChrome } from "@/components/realti/search-chrome";
import { getSession, isFreshSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { getSearchName } from "@/lib/members";
import { countSentIntents } from "@/lib/searches/counts";
import { listSearchSwitcher, redirectsHome } from "@/lib/searches/switcher";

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
  const [searchName, offersBadge, switcher] = await Promise.all([
    getSearchName(searchId),
    role === "realtor" ? countSentIntents(searchId) : undefined,
    listSearchSwitcher(session.user.id),
  ]);
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  // "/" sends an owner with no other active membership straight to their search (app/page.tsx),
  // so All searches would loop for them. Everyone else gets the list there.
  const allSearches = !redirectsHome(switcher.rows);

  return (
    <>
      <SearchChrome
        searchId={searchId}
        searchName={searchName}
        offers={offers}
        offersBadge={offersBadge}
        user={user}
        allSearches={allSearches}
        switcher={switcher}
      >
        {children}
      </SearchChrome>
      {/* Mounted here once for every /s page, so it stays put across their navigations. */}
      <PasskeyOffer fresh={isFreshSession(session.session.createdAt)} />
    </>
  );
}
