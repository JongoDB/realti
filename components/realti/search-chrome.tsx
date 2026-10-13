"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { AccountUser } from "@/components/realti/account-menu";
import { AppHeader } from "@/components/realti/app-header";
import { DesktopNav } from "@/components/realti/desktop-nav";
import { FramedSearch } from "@/components/realti/search-frame";
import { TabBar } from "@/components/realti/tab-bar";
import { isSubPage } from "@/lib/search-nav";

// The frame around every page in a search. Sub-pages bring their own back control and bottom bar,
// so below lg they get neither the phone header nor the tab bar (and so no tab bar spacer).
// The desktop nav shows at lg and up on every page.
export function SearchChrome({
  searchId,
  searchName,
  offers,
  offersBadge,
  user,
  allSearches,
  children,
}: {
  searchId: string;
  searchName: string | null;
  offers: boolean;
  offersBadge?: number;
  user: AccountUser;
  allSearches: boolean;
  children?: ReactNode;
}) {
  const path = usePathname() ?? "";
  const phoneFrame = !isSubPage(searchId, path);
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
      {phoneFrame ? (
        <AppHeader user={user} searchId={searchId} allSearches={allSearches} className="lg:hidden" />
      ) : null}
      <FramedSearch searchId={searchId}>{children}</FramedSearch>
      {phoneFrame ? <TabBar searchId={searchId} offers={offers} offersBadge={offersBadge} className="lg:hidden" /> : null}
    </div>
  );
}
