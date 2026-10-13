"use client";

import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

type SegmentedProps = Omit<ToggleGroupPrimitive.ToggleGroupSingleProps, "type"> & {
  "aria-label": string;
};

function Segmented({ value: valueProp, defaultValue, onValueChange, className, ...props }: SegmentedProps) {
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue ?? "");
  const value = valueProp ?? uncontrolledValue;

  return (
    <ToggleGroupPrimitive.Root
      data-slot="segmented"
      type="single"
      value={value}
      onValueChange={(next) => {
        // Radix sends "" when the active item is clicked again; a segmented control never deselects.
        if (!next) return;
        if (valueProp === undefined) setUncontrolledValue(next);
        onValueChange?.(next);
      }}
      className={cn(
        "grid grid-flow-col auto-cols-fr overflow-hidden rounded-control border border-line-strong bg-surface",
        className,
      )}
      {...props}
    />
  );
}

function SegmentedItem({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="segmented-item"
      className={cn(
        "h-11 border-line-strong text-sm font-medium text-ink transition-colors duration-150 not-first:border-l focus-visible:-outline-offset-2 data-[state=on]:bg-ink data-[state=on]:focus-visible:outline-white data-[state=on]:font-semibold data-[state=on]:text-white",
        className,
      )}
      {...props}
    />
  );
}

export { Segmented, SegmentedItem };
