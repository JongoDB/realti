"use client";

import { Check, ChevronDown, LayoutGrid, Plus } from "lucide-react";
import Link from "next/link";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { dataRightsCopy } from "@/lib/copy/data-rights";
import { frameCopy } from "@/lib/copy";
import { searchManagementCopy as copy } from "@/lib/copy/search-management";
import { errorMessage } from "@/lib/errors";
import { ownedSearchCap, redirectsHome, type SearchSwitcherData } from "@/lib/searches/switcher-types";
import { cn } from "@/lib/utils";

export function SearchSwitcher({ searchId, searchName, data, label, className }: {
  searchId: string; searchName: string; data: SearchSwitcherData; label: string; className?: string;
}) {
  const grouped = data.rows.some(row => row.owned) && data.rows.some(row => !row.owned);
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label={label} className={cn("inline-flex h-11 max-w-64 min-w-0 items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-sm font-medium text-ink transition-colors duration-150 hover:bg-ground", className)}>
      <span className="truncate">{searchName}</span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)] motion-reduce:animate-none">
      {[true, false].map(owned => {
        const rows = data.rows.filter(row => row.owned === owned);
        if (!rows.length) return null;
        return <DropdownMenuGroup key={String(owned)} aria-label={grouped ? (owned ? copy.owned : copy.shared) : undefined}>
          {grouped ? <DropdownMenuLabel>{owned ? copy.owned : copy.shared}</DropdownMenuLabel> : null}
          {rows.map(row => <DropdownMenuItem asChild key={row.searchId} className="h-auto min-h-11">
            <Link href={`/s/${row.searchId}`} aria-current={row.searchId === searchId ? "page" : undefined}>
              <span className="min-w-0 flex-1 break-words">{row.deletionRequestId && !row.owned ? dataRightsCopy.scheduledTitle : row.name}</span>
              {row.searchId === searchId ? <Check aria-hidden="true" /> : null}
            </Link>
          </DropdownMenuItem>)}
        </DropdownMenuGroup>;
      })}
      <DropdownMenuSeparator />
      {data.ownedCount >= ownedSearchCap ? <DropdownMenuItem disabled className="h-auto min-h-11 items-start py-3 leading-relaxed opacity-100!">{data.deletionEnabled ? dataRightsCopy.searchCap : errorMessage("search_cap")}</DropdownMenuItem> :
        <DropdownMenuItem asChild className="h-11"><Link href="/searches/new"><Plus aria-hidden="true" />{copy.newSearch}</Link></DropdownMenuItem>}
      {!redirectsHome(data.rows) ? <DropdownMenuItem asChild className="h-11"><Link href="/"><LayoutGrid aria-hidden="true" />{frameCopy.allSearches}</Link></DropdownMenuItem> : null}
    </DropdownMenuContent>
  </DropdownMenu>;
}
