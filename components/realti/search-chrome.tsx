"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { AccountUser } from "@/components/realti/account-menu";
import { AppHeader, type PeopleAvatar } from "@/components/realti/app-header";
import { DesktopNav } from "@/components/realti/desktop-nav";
import { FramedSearch, useFramedSearchId, useHiddenPhoneChrome } from "@/components/realti/search-frame";
import { TabBar } from "@/components/realti/tab-bar";
import type { SearchSwitcherData } from "@/lib/searches/switcher-types";
import { isSubPage, searchNavItems } from "@/lib/search-nav";

// The frame around every page in a search. Sub-pages bring their own back control and bottom bar,
// so below lg they get neither the phone header nor the tab bar (and so no tab bar spacer).
// The desktop nav shows at lg and up on every page.
export function SearchChrome({
  searchId,
  shell = false,
  searchName,
  offers,
  offersBadge,
  user,
  allSearches,
  switcher,
  people = [],
  children,
}: {
  searchId: string;
  shell?: boolean;
  searchName: string | null;
  offers: boolean;
  offersBadge?: number;
  user: AccountUser;
  allSearches: boolean;
  switcher: SearchSwitcherData;
  people?: readonly PeopleAvatar[];
  children?: ReactNode;
}) {
  const path = usePathname() ?? "";
  const phoneFrame = !isSubPage(searchId, path);
  const peopleHref = `/s/${searchId}/members`;
  const peopleCurrent = path === peopleHref || path.startsWith(`${peopleHref}/`);
  const items = searchNavItems(searchId, path, { offers, offersBadge });
  const nav = phoneFrame ? items : null;
  return (
    <div className="min-h-dvh" data-shell={shell ? "ios" : undefined} data-native-path={path} data-native-nav={JSON.stringify(nav)}>
      <DesktopNav
        searchId={searchId}
        searchName={searchName}
        offers={offers}
        offersBadge={offersBadge}
        user={user}
        allSearches={allSearches}
        switcher={switcher}
        className="hidden lg:block"
      />
      {phoneFrame ? (
        <AppHeader user={user} searchId={searchId} allSearches={allSearches} people={people} peopleCurrent={peopleCurrent} className="lg:hidden" />
      ) : null}
      <FramedSearch searchId={searchId} hiddenPhoneChrome={phoneFrame ? null : { user, allSearches, offers, offersBadge, people }}>
        {children}
      </FramedSearch>
      {phoneFrame ? <TabBar searchId={searchId} offers={offers} offersBadge={offersBadge} className="lg:hidden" /> : null}
    </div>
  );
}

// Not found and errors inside a search. A missing or failing home has no back control or vote bar
// of its own, so where the chrome hid the phone header and tab bar for that sub-page, this draws
// them around the page instead. Everywhere else the chrome already drew them.
export function SearchPhoneFrame({ children }: { children: ReactNode }) {
  const searchId = useFramedSearchId();
  const chrome = useHiddenPhoneChrome();
  if (!searchId || !chrome) return children;
  return (
    <>
      <AppHeader user={chrome.user} searchId={searchId} allSearches={chrome.allSearches} people={chrome.people} className="lg:hidden" />
      {children}
      <TabBar searchId={searchId} offers={chrome.offers} offersBadge={chrome.offersBadge} className="lg:hidden" />
    </>
  );
}
