"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { filterHomeTypes, filterStatuses, listCopy } from "@/lib/copy/list";
import { liveDollarsToCents } from "@/lib/homes/filter-list";
import type { HomeSaver } from "@/lib/homes/commands";
import { activeFilterCount, emptyFilters, type ListFilters } from "./list-view";

const copy = listCopy.filters;

const bedOptions = ["1", "2", "3", "4", "5"];
const bathOptions = ["1", "1.5", "2", "3", "4"];
const voteOptions = ["yes", "maybe", "no", "unvoted"] as const;
const groupOptions = ["city", "status", "type", "site", "added"] as const;
const siteOptions = ["zillow", "redfin", "realtor", "other"] as const;

// The mockup's filter glyph (docs/mockups/Main.dc.html).
function FiltersIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" className={className}>
      <path d="M20 7h-9" />
      <path d="M14 17H4" />
      <circle cx="17" cy="17" r="3" />
      <circle cx="7" cy="7" r="3" />
    </svg>
  );
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  const Title = htmlFor ? "label" : "span";
  return (
    <div className="flex flex-col gap-2">
      <Title htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {label}
      </Title>
      {children}
      {hint}
    </div>
  );
}

function Choice({
  label,
  value,
  onValueChange,
  options,
  anyLabel = copy.any,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  anyLabel?: string;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="any">{anyLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

// Beds, baths, and the viewer's vote as segmented controls. Their "Any" is the empty value.
function Steps({
  label,
  value,
  onValueChange,
  options,
  itemClassName = "px-1",
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  itemClassName?: string;
}) {
  return (
    <Field label={label}>
      <Segmented aria-label={label} value={value || "any"} onValueChange={(next) => onValueChange(next === "any" ? "" : next)}>
        <SegmentedItem value="any">{copy.any}</SegmentedItem>
        {options.map((option) => (
          <SegmentedItem key={option.value} value={option.value} className={itemClassName}>
            {option.label}
          </SegmentedItem>
        ))}
      </Segmented>
    </Field>
  );
}

export type FilterDraft = { filters: ListFilters; group: string };

// The Filters sheet (docs/specs/ui-overhaul.md § Homes list): a bottom sheet on phone and a
// dialog from 768px. Changes stay in a draft until "Show N homes" applies them; closing it any
// other way, Back included, drops the draft.
export function FiltersSheet({
  filters,
  group,
  savers,
  countFor,
  onApply,
}: {
  filters: ListFilters;
  group: string;
  savers: readonly HomeSaver[];
  countFor: (draft: FilterDraft) => number;
  onApply: (draft: FilterDraft) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterDraft>({ filters, group });
  const ids = { price: useId(), from: useId(), through: useId(), priceHint: useId() };
  const active = activeFilterCount(filters);
  const priceInvalid = draft.filters.maxPrice.trim() !== "" && liveDollarsToCents(draft.filters.maxPrice) == null;
  const count = countFor(draft);

  function set(patch: Partial<ListFilters>) {
    setDraft((current) => ({ ...current, filters: { ...current.filters, ...patch } }));
  }

  function apply() {
    const next = priceInvalid ? { ...draft, filters: { ...draft.filters, maxPrice: "" } } : draft;
    onApply(next);
    setOpen(false);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft({ filters, group });
        setOpen(next);
      }}
    >
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label={copy.button(active)}
          className="relative flex size-11 flex-none items-center justify-center rounded-control border border-line-strong bg-surface text-ink transition-colors duration-150 hover:bg-ground lg:w-auto lg:gap-2 lg:px-3.5 lg:text-sm lg:font-semibold"
        >
          <FiltersIcon className="size-[19px] lg:size-[17px]" />
          <span aria-hidden="true" className="hidden lg:inline">
            {copy.title}
          </span>
          {active > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-ground bg-brand px-1 text-[11px] leading-none font-[650] text-white tabular-nums lg:static lg:h-5 lg:min-w-5 lg:border-0 lg:font-bold"
            >
              {active}
            </span>
          ) : null}
        </button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription className="sr-only">{copy.description}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-5 pt-2 pb-4 md:px-0 md:pt-0">
          <Steps
            label={copy.beds}
            value={draft.filters.minBeds}
            onValueChange={(minBeds) => set({ minBeds })}
            options={bedOptions.map((value) => ({ value, label: `${value}+` }))}
          />
          <Steps
            label={copy.baths}
            value={draft.filters.minBaths}
            onValueChange={(minBaths) => set({ minBaths })}
            options={bathOptions.map((value) => ({ value, label: `${value}+` }))}
          />
          <Field
            label={copy.maxPrice}
            htmlFor={ids.price}
            hint={
              <p id={ids.priceHint} className={priceInvalid ? "text-sm text-no-text" : "text-sm text-muted"}>
                {copy.maxPriceHint}
              </p>
            }
          >
            <div className="relative">
              <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
                $
              </span>
              <Input
                id={ids.price}
                inputMode="numeric"
                autoComplete="off"
                placeholder={copy.noMax}
                value={draft.filters.maxPrice}
                aria-invalid={priceInvalid || undefined}
                aria-describedby={ids.priceHint}
                onChange={(event) => set({ maxPrice: event.target.value })}
                className="pl-7"
              />
            </div>
          </Field>
          <Steps
            label={copy.myVote}
            value={draft.filters.myVote === "any" ? "" : draft.filters.myVote}
            onValueChange={(myVote) => set({ myVote: myVote || "any" })}
            options={voteOptions.map((value) => ({ value, label: copy.votes[value] }))}
            // Five choices across a phone: "Not voted" stays on one line at 13px.
            itemClassName="px-0.5 text-[13px] whitespace-nowrap md:text-sm"
          />
          <Choice
            label={copy.status}
            value={draft.filters.status}
            onValueChange={(status) => set({ status })}
            options={[...filterStatuses, { value: "not_entered", label: copy.notEntered }]}
          />
          <Choice
            label={copy.homeType}
            value={draft.filters.propertyType}
            onValueChange={(propertyType) => set({ propertyType })}
            options={[...filterHomeTypes, { value: "not_entered", label: copy.notEntered }]}
          />
          <Choice
            label={copy.site}
            value={draft.filters.site}
            onValueChange={(site) => set({ site })}
            options={siteOptions.map((value) => ({ value, label: copy.sites[value] }))}
          />
          <Choice
            label={copy.addedBy}
            value={draft.filters.addedBy}
            onValueChange={(addedBy) => set({ addedBy })}
            anyLabel={copy.anyone}
            options={savers.map((saver) => ({
              value: saver.userId,
              label: saver.formerMember ? copy.formerMember(saver.name) : saver.name,
            }))}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold text-ink">{copy.added}</legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.from} className="text-sm text-muted">
                  {copy.addedFrom}
                </label>
                <Input
                  id={ids.from}
                  type="date"
                  value={draft.filters.addedFrom}
                  onChange={(event) => set({ addedFrom: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.through} className="text-sm text-muted">
                  {copy.addedThrough}
                </label>
                <Input
                  id={ids.through}
                  type="date"
                  value={draft.filters.addedThrough}
                  onChange={(event) => set({ addedThrough: event.target.value })}
                />
              </div>
            </div>
          </fieldset>
          <Choice
            label={copy.groupBy}
            value={draft.group || "any"}
            onValueChange={(next) => setDraft((current) => ({ ...current, group: next === "any" ? "" : next }))}
            anyLabel={copy.groupNone}
            options={groupOptions.map((value) => ({ value, label: copy.groups[value] }))}
          />
        </div>
        <SheetFooter className="sticky bottom-0 flex-row items-center gap-2 border-t border-line bg-surface md:static md:border-0 md:p-0 md:pt-2">
          <Button
            variant="ghost"
            onClick={() => setDraft({ filters: emptyFilters, group: "" })}
            className="h-12"
          >
            {copy.clear}
          </Button>
          <Button size="lg" onClick={apply} className="flex-1 md:flex-none">
            {copy.show(count)}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
