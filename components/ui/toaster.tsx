"use client";

import type { CSSProperties } from "react";
import { Toaster as Sonner, toast, type ToasterProps } from "sonner";

// Sonner injects unlayered CSS, which beats Tailwind's layered utilities. Its own
// variables carry the colors and radius (and theme the Undo action button too);
// the shadow has no variable, so it needs the important modifier.
const tokenVariables = {
  "--normal-bg": "var(--color-surface)",
  "--normal-text": "var(--color-ink)",
  "--normal-border": "var(--color-line)",
  "--border-radius": "var(--radius-control)",
} as CSSProperties;

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-center"
      style={tokenVariables}
      toastOptions={{
        classNames: {
          toast: "rounded-control border border-line bg-surface font-sans text-ink shadow-float!",
        },
      }}
      {...props}
    />
  );
}

export { Toaster, toast };
