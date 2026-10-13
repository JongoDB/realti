"use client";

import { ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AccountMenu, type AccountUser } from "@/components/realti/account-menu";
import { Wordmark } from "@/components/realti/wordmark";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";
import { searchNavItems } from "@/lib/search-nav";
import { cn } from "@/lib/utils";

export function DesktopNav({
  searchId,
  searchName,
  offers,
  offersBadge,
  user,
  allSearches = false,
  className,
}: {
  searchId: string;
  searchName: string | null;
  offers: boolean;
  offersBadge?: number;
  user: AccountUser;
  allSearches?: boolean;
  className?: string;
}) {
  const path = usePathname() ?? "";
  const items = searchNavItems(searchId, path, { offers, offersBadge });
  const add = items.find((item) => item.key === "add");
  const sections = items.filter((item) => item.key !== "add");
  return (
    <header className={cn("h-16 border-b border-line bg-surface", className)}>
      <div className="mx-auto flex h-full max-w-[1280px] items-center gap-6 pr-[max(2rem,env(safe-area-inset-right))] pl-[max(2rem,env(safe-area-inset-left))]">
        <Wordmark searchId={searchId} />
        {/* The switcher goes to "/", which sends an owner with no other search straight back
            here. For them the name is plain text (the layout's allSearches rule). */}
        {searchName && allSearches ? (
          <Link
            href="/"
            aria-label={frameCopy.switchSearch(searchName)}
            className="inline-flex h-11 max-w-64 min-w-0 items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-sm font-medium text-ink transition-colors duration-150 hover:bg-ground"
          >
            <span className="truncate">{searchName}</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
          </Link>
        ) : searchName ? (
          <span className="max-w-64 min-w-0 truncate text-sm font-medium text-ink">{searchName}</span>
        ) : null}
        <nav aria-label={frameCopy.sectionsNav} className="flex-1">
          <ul className="flex items-center gap-1">
            {sections.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={item.current ? "page" : undefined}
                  className={cn(
                    "inline-flex h-11 items-center gap-2 rounded-control px-3.5 text-sm transition-colors duration-150",
                    item.current ? "bg-brand-tint font-semibold text-brand" : "font-medium text-muted hover:bg-chip hover:text-ink",
                  )}
                >
                  {item.badge ? (
                    <>
                      <span aria-hidden="true">{item.label}</span>
                      <span
                        aria-hidden="true"
                        className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-no px-1.5 text-[11px] leading-none font-bold text-white tabular-nums"
                      >
                        {item.badge}
                      </span>
                      <span className="sr-only">{frameCopy.waiting(item.label, item.badge)}</span>
                    </>
                  ) : (
                    item.label
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {add ? (
          <Button asChild size="sm" className="h-11">
            <Link href={add.href} aria-current={add.current ? "page" : undefined}>
              <Plus aria-hidden="true" className="size-4" strokeWidth={2.4} />
              {add.label}
            </Link>
          </Button>
        ) : null}
        <AccountMenu user={user} searchId={searchId} allSearches={allSearches} />
      </div>
    </header>
  );
}
