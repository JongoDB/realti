import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Register the @theme radius, shadow, and easing names from app/globals.css so they conflict
// with the built-in ones (rounded-control vs rounded-full). Colors and font families already
// merge through tailwind-merge's catch-all theme validators.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ["card", "control"],
      shadow: ["float"],
      ease: ["out-soft"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
