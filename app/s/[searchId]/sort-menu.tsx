"use client";

import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { homeSortLabels } from "@/lib/copy";
import { listCopy } from "@/lib/copy/list";
import { homeSorts, isHomeSort, type HomeSort } from "@/lib/homes/sort-list";
import { cn } from "@/lib/utils";

// Rows match DropdownMenuItem's look, 44px tall, with a check on the chosen sort.
const rowClass =
  "relative flex h-11 cursor-default items-center gap-2 rounded-[8px] pr-9 pl-3 text-sm text-ink outline-hidden select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-brand data-[highlighted]:bg-brand-tint data-[state=checked]:font-semibold";

// "Best fit first ⌄". Phone: a text button on the result-count row. Desktop: a 44px button next
// to Filters (docs/mockups/Main.dc.html, DesktopHomes.dc.html).
export function SortMenu({
  sort,
  onSort,
  variant,
  className,
}: {
  sort: HomeSort;
  onSort: (sort: HomeSort) => void;
  variant: "text" | "button";
  className?: string;
}) {
  const label = homeSortLabels[sort];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={listCopy.sort.button(label)}
          className={cn(
            variant === "text"
              ? "flex h-10 items-center gap-1 rounded-control text-[13px] font-[550] text-ink"
              : "flex h-11 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3.5 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-ground",
            className,
          )}
        >
          {label}
          <ChevronDown aria-hidden="true" strokeWidth={2.2} className={variant === "text" ? "size-3.5" : "size-[15px]"} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-56">
        <DropdownMenuLabel>{listCopy.sort.menu}</DropdownMenuLabel>
        <DropdownMenuPrimitive.RadioGroup
          value={sort}
          onValueChange={(value) => {
            if (isHomeSort(value)) onSort(value);
          }}
        >
          {homeSorts.map((option) => (
            <DropdownMenuPrimitive.RadioItem key={option} value={option} className={rowClass}>
              {homeSortLabels[option]}
              <span className="absolute right-3 flex size-4 items-center justify-center">
                <DropdownMenuPrimitive.ItemIndicator>
                  <Check aria-hidden="true" className="size-4 text-brand" />
                </DropdownMenuPrimitive.ItemIndicator>
              </span>
            </DropdownMenuPrimitive.RadioItem>
          ))}
        </DropdownMenuPrimitive.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
