"use client";

import { Check } from "lucide-react";
import { useState, type ComponentProps, type MouseEvent } from "react";
import { cn } from "@/lib/utils";

type ToggleChipProps = Omit<ComponentProps<"button">, "type" | "aria-pressed"> & {
  // Controlled when passed; otherwise the chip keeps its own state from defaultPressed.
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
};

// The Brief's home-type chip (docs/mockups/Brief.dc.html): fully round, 40px tall, and a 44px
// hit area through the ::after overhang. On: the brand border, the brand tint, and a check.
function ToggleChip({
  pressed: pressedProp,
  defaultPressed = false,
  onPressedChange,
  onClick,
  className,
  children,
  ...props
}: ToggleChipProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultPressed);
  const pressed = pressedProp ?? uncontrolled;
  return (
    <button
      type="button"
      data-slot="toggle-chip"
      aria-pressed={pressed}
      data-state={pressed ? "on" : "off"}
      className={cn(
        "relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm whitespace-nowrap transition-colors duration-150 after:absolute after:inset-x-0 after:-inset-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
        pressed
          ? "border-[1.5px] border-brand bg-brand-tint pl-2.5 font-[650] text-brand"
          : "border-line-strong bg-surface font-[550] text-ink hover:bg-ground",
        className,
      )}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        if (pressedProp === undefined) setUncontrolled(!pressed);
        onPressedChange?.(!pressed);
      }}
      {...props}
    >
      {pressed ? <Check aria-hidden="true" strokeWidth={2.6} className="size-4" /> : null}
      {children}
    </button>
  );
}

export { ToggleChip };
