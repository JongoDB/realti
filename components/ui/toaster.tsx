"use client";

import type { CSSProperties } from "react";
import { Toaster as Sonner, toast, type ToasterProps } from "sonner";
import { cn } from "@/lib/utils";

// Sonner injects unlayered CSS, which beats Tailwind's layered utilities. Its own
// variables carry the colors and radius (and theme the Undo action button too);
// the shadow has no variable, so it needs the important modifier.
const tokenVariables = {
  "--normal-bg": "var(--color-surface)",
  "--normal-text": "var(--color-ink)",
  "--normal-border": "var(--color-line)",
  "--border-radius": "var(--radius-control)",
} as CSSProperties;

// Caller props go first; style and toastOptions are merged after them, so passing
// either adds to the token theme instead of replacing it.
function Toaster({ position = "top-center", style, toastOptions, ...props }: ToasterProps) {
  return (
    <Sonner
      {...props}
      position={position}
      style={{ ...tokenVariables, ...style }}
      toastOptions={{
        ...toastOptions,
        classNames: {
          ...toastOptions?.classNames,
          toast: cn("font-sans shadow-float!", toastOptions?.classNames?.toast),
        },
      }}
    />
  );
}

export { Toaster, toast };
