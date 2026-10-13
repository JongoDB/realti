"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// Off is a muted track and on is brand, each with a white thumb, so the state never rests on
// color alone: the thumb's side says it too.
function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "relative inline-flex h-[26px] w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted/45",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-[22px] rounded-full bg-white shadow-[0_1px_3px_rgb(24_33_43/0.25)] transition-transform duration-150 data-[state=checked]:translate-x-[18px] data-[state=unchecked]:translate-x-0"
      />
    </SwitchPrimitive.Root>
  );
}

type SwitchRowProps = Omit<ComponentProps<typeof SwitchPrimitive.Root>, "children"> & {
  label: ReactNode;
  description?: ReactNode;
};

// A Brief rule row (Must have, Nice to have): the label and the switch share one label element at
// least 44px tall, so the whole row toggles it.
function SwitchRow({ label, description, id, className, ...props }: SwitchRowProps) {
  const autoId = useId();
  const switchId = id ?? `${autoId}-switch`;
  const descriptionId = description ? `${autoId}-description` : undefined;
  return (
    <label
      htmlFor={switchId}
      data-slot="switch-row"
      className={cn("flex min-h-11 cursor-pointer items-center justify-between gap-4 py-2", className)}
    >
      <span className="flex min-w-0 flex-col">
        <span className="text-[15px] font-medium text-ink">{label}</span>
        {description ? (
          <span id={descriptionId} className="text-[13px] text-muted">
            {description}
          </span>
        ) : null}
      </span>
      <Switch id={switchId} aria-describedby={descriptionId} {...props} />
    </label>
  );
}

export { Switch, SwitchRow };
