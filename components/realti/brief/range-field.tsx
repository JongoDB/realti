"use client";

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
import { briefCopy } from "@/lib/copy/brief";
import { cn } from "@/lib/utils";
import { rangeKind, rangePresets, rangeText, type RangeKey } from "./brief-state";
import { NumberInput } from "./number-input";

// A set tile wears the brand border and the light brand tint (docs/mockups/Brief.dc.html).
const setTile = "border-[1.5px] border-brand bg-[#F3F7F8]";
const emptyTile = "border border-line-strong bg-surface hover:bg-ground";

function inputCopy(field: RangeKey) {
  const kind = rangeKind(field);
  if (kind === "price") return { label: briefCopy.price.input, unit: undefined };
  if (kind === "sqft") return { label: briefCopy.size.sqftInput, unit: "sqft" };
  return { label: briefCopy.size.acresInput, unit: "acres" };
}

// Price, living area, and lot (spec § Brief): a tile that opens a sheet with typed entry and
// presets. Picking a preset closes it; typed values apply as they become valid.
export function RangeField({
  field,
  value,
  onChange,
  variant,
  label,
  title,
}: {
  field: RangeKey;
  value: number | null;
  onChange: (value: number | null) => void;
  // price: the label over the value in a 52px tile. size: the value and a min/max tag in a 44px tile.
  variant: "price" | "size";
  // price: "Minimum" or "Maximum", shown. size: "Living area" or "Lot", for screen readers.
  label: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const set = value != null;
  const text = rangeText(field, value);
  const isMin = field.startsWith("min");
  const none = isMin ? briefCopy.noMin : briefCopy.noMax;
  const input = inputCopy(field);
  const presets = [null, ...rangePresets[rangeKind(field)]];

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {variant === "price" ? (
          <button
            type="button"
            data-slot="brief-tile"
            data-set={set}
            className={cn(
              "flex h-[52px] w-full min-w-0 flex-col items-start justify-center rounded-control px-3 text-left transition-colors duration-150",
              set ? setTile : emptyTile,
            )}
          >
            <span className={cn("text-xs", set ? "text-brand" : "text-muted")}>{label}</span>
            <span
              className={cn(
                "max-w-full truncate text-[15px]",
                set ? "font-[650] text-ink tabular-nums" : "font-semibold text-muted",
              )}
            >
              {text}
            </span>
          </button>
        ) : (
          <button
            type="button"
            data-slot="brief-tile"
            data-set={set}
            className={cn(
              "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-control px-3 text-left text-[15px] transition-colors duration-150",
              set ? cn(setTile, "font-semibold text-ink") : cn(emptyTile, "text-muted"),
            )}
          >
            <span className="sr-only">{label} </span>
            <span className="truncate tabular-nums">{text}</span>
            <span className={cn("text-xs", set ? "font-[550] text-brand" : "text-muted")}>
              {isMin ? briefCopy.size.minTag : briefCopy.size.maxTag}
            </span>
          </button>
        )}
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{briefCopy.subtitle}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-5 pt-2 pb-4 md:px-0 md:pt-0">
          <NumberInput
            field={field}
            value={value}
            onChange={onChange}
            label={input.label}
            labelClassName="text-sm font-semibold text-ink"
            placeholder={none}
            unit={input.unit}
            onEnter={() => setOpen(false)}
          />
          <div role="group" aria-label={briefCopy.presets} className="grid grid-cols-2 gap-2">
            {presets.map((preset) => {
              const chosen = preset === value;
              return (
                <button
                  key={preset ?? "none"}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => {
                    onChange(preset);
                    setOpen(false);
                  }}
                  className={cn(
                    "h-11 rounded-control px-3 text-[15px] tabular-nums transition-colors duration-150",
                    chosen
                      ? "border-[1.5px] border-brand bg-brand-tint font-semibold text-brand"
                      : "border border-line-strong bg-surface text-ink hover:bg-ground",
                  )}
                >
                  {preset == null ? none : rangeText(field, preset)}
                </button>
              );
            })}
          </div>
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
