"use client";

import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

type SegmentedProps = Omit<ToggleGroupPrimitive.ToggleGroupSingleProps, "type"> & {
  "aria-label": string;
};

// Controlled whenever the caller passes `value`, even as undefined: "nothing selected" is a
// controlled value too, and it has to hold after a click until the caller passes a new one.
function segmentedValue(props: { value?: string }, uncontrolledValue: string) {
  return "value" in props ? (props.value ?? "") : uncontrolledValue;
}

// What a pick does: report it, and keep it only when uncontrolled. Radix sends "" when the
// selected item is clicked again; a segmented control never deselects, so that does nothing.
function segmentedSelect(next: string, props: { value?: string }) {
  if (!next) return null;
  return { notify: next, keep: !("value" in props) };
}

function Segmented(props: SegmentedProps) {
  const { defaultValue, onValueChange, className, ...rest } = props;
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue ?? "");

  return (
    <ToggleGroupPrimitive.Root
      data-slot="segmented"
      {...rest}
      type="single"
      value={segmentedValue(props, uncontrolledValue)}
      onValueChange={(next) => {
        const pick = segmentedSelect(next, props);
        if (!pick) return;
        if (pick.keep) setUncontrolledValue(pick.notify);
        onValueChange?.(pick.notify);
      }}
      className={cn(
        "grid grid-flow-col auto-cols-fr overflow-hidden rounded-control border border-line-strong bg-surface",
        className,
      )}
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

export { Segmented, SegmentedItem, segmentedSelect, segmentedValue };
