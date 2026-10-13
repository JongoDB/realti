"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { BuyerBrief } from "@/lib/brief/model";
import { briefCopy, type MoreRuleKey } from "@/lib/copy/brief";
import { moreRulesSet } from "./brief-state";
import { NumberInput } from "./number-input";

const copy = briefCopy.moreRules;

const groups: { key: keyof typeof copy.groups; fields: MoreRuleKey[] }[] = [
  { key: "rooms", fields: ["maxBeds", "maxBaths", "maxGarageStalls"] },
  { key: "parking", fields: ["minParkingSpaces", "maxParkingSpaces", "minStories", "maxStories"] },
  { key: "perSqft", fields: ["minPricePerSqftCents", "maxPricePerSqftCents"] },
  {
    key: "listing",
    fields: ["minYearBuilt", "maxYearBuilt", "minDaysOnMarket", "maxDaysOnMarket", "maxHoaMonthlyCents", "maxTaxAnnualCents"],
  },
];

// The remaining minimums and maximums (spec § Brief): a row with a summary, an "N set" pill, and a
// chevron, opening a sheet of typed fields. Each valid value applies as it is typed.
export function MoreRulesSheet({
  draft,
  onChange,
}: {
  draft: BuyerBrief;
  onChange: (key: MoreRuleKey, value: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = moreRulesSet(draft);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className="flex min-h-16 w-full break-inside-avoid items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-left leading-[normal] transition-colors duration-150 hover:bg-ground lg:mb-3"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-[650] text-ink">{copy.title}</span>
            <span className="mt-0.5 block text-[13px] text-muted">{copy.summary}</span>
          </span>
          {count > 0 ? (
            <span className="flex h-6 shrink-0 items-center rounded-full bg-brand-tint px-2 text-xs font-[650] text-brand">
              {copy.set(count)}
            </span>
          ) : null}
          <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted" strokeWidth={2.2} />
        </button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription>{copy.description}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-5 pt-2 pb-4 md:px-0 md:pt-0">
          {groups.map((group) => (
            <fieldset key={group.key}>
              <legend className="mb-3 text-[15px] font-[650] text-ink">{copy.groups[group.key]}</legend>
              <div className="grid grid-cols-2 gap-3">
                {group.fields.map((field) => (
                  <NumberInput
                    key={field}
                    field={field}
                    value={draft[field]}
                    onChange={(value) => onChange(field, value)}
                    label={copy.fields[field]}
                    onEnter={() => setOpen(false)}
                  />
                ))}
              </div>
              <p className="mt-2 text-[13px] text-muted">{copy.hints[group.key]}</p>
            </fieldset>
          ))}
        </div>
        <SheetFooter className="sticky bottom-0 border-t border-line bg-surface md:static md:border-0 md:p-0 md:pt-2">
          <Button size="lg" onClick={() => setOpen(false)}>
            {briefCopy.done}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
