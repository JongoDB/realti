"use client";

import { ClipboardList, FileText, Home, ListChecks, Plus, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { frameCopy } from "@/lib/copy";
import { searchNavItems, type NavKey } from "@/lib/search-nav";
import { cn } from "@/lib/utils";

const icons: Record<Exclude<NavKey, "add">, LucideIcon> = {
  homes: Home,
  offers: FileText,
  plan: ClipboardList,
  brief: ListChecks,
  people: Users,
};

const columns: Record<number, string> = { 3: "grid-cols-3", 5: "grid-cols-5" };

// className goes on both the bar and its spacer, so hiding one (lg:hidden) hides the other.
export function TabBar({
  searchId,
  offers,
  offersBadge,
  className,
}: {
  searchId: string;
  offers: boolean;
  offersBadge?: number;
  className?: string;
}) {
  const path = usePathname() ?? "";
  const items = searchNavItems(searchId, path, { offers, offersBadge });
  return (
    <>
      {/* Holds the fixed bar's height at the end of the page, so the last content scrolls clear of it. */}
      <div
        aria-hidden="true"
        data-slot="tab-bar-spacer"
        className={cn("h-[calc(84px+env(safe-area-inset-bottom))]", className)}
      />
      {/* data-slot="tab-bar" also turns on the page's scroll padding (globals.css). */}
      <nav
        aria-label={frameCopy.sectionsNav}
        data-slot="tab-bar"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur-md",
          className,
        )}
      >
        <ul className={cn("mx-auto grid max-w-xl", columns[items.length])}>
          {items.map((item) => {
            const current = item.current ? ("page" as const) : undefined;
            if (item.key === "add") {
              return (
                <li key={item.key} className="flex min-h-15 items-center justify-center">
                  <Link
                    href={item.href}
                    aria-label={item.label}
                    aria-current={current}
                    className="-mt-5 flex size-13 items-center justify-center rounded-card bg-brand text-white shadow-[0_6px_18px_rgb(31_78_90/0.3)] transition-colors duration-150 hover:bg-brand-strong"
                  >
                    <Plus aria-hidden="true" className="size-6" strokeWidth={2.4} />
                  </Link>
                </li>
              );
            }
            const Icon = icons[item.key];
            return (
              <li key={item.key} className="flex">
                <Link
                  href={item.href}
                  aria-current={current}
                  className={cn(
                    "flex min-h-15 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] leading-tight",
                    item.current ? "font-semibold text-brand" : "text-muted",
                  )}
                >
                  <span
                    className={cn(
                      "relative flex h-8 w-13 items-center justify-center rounded-full",
                      item.current && "bg-brand-tint",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-5" />
                    {item.badge ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-no px-1 text-[10px] leading-none font-bold text-white tabular-nums"
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </span>
                  {item.badge ? (
                    <>
                      {/* One sr-only phrase: a separate ", n waiting" span reads as "Offers , n waiting". */}
                      <span aria-hidden="true">{item.label}</span>
                      <span className="sr-only">{frameCopy.waiting(item.label, item.badge)}</span>
                    </>
                  ) : (
                    item.label
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
