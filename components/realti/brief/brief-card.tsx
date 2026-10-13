import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// A Brief section (docs/mockups/Brief.dc.html): a white card with an 18px radius, a 1px line, 16px
// padding, and a 15px title. Inside, lines are the font's normal height, as in the mockup (the page
// body is 1.5). In the desktop columns each card keeps to one column.
export function BriefCard({
  title,
  helper,
  hideTitle = false,
  flush = false,
  className,
  children,
}: {
  title: string;
  helper?: ReactNode;
  // The Rooms card names each control instead, so its title is for screen readers only.
  hideTitle?: boolean;
  // The card lays out its own spacing under the title (Size).
  flush?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn("break-inside-avoid rounded-card border border-line bg-surface p-4 leading-[normal] lg:mb-3", className)}
    >
      <h2
        id={id}
        className={
          hideTitle
            ? "sr-only"
            : cn("text-[15px] font-[650] text-ink", helper ? "mb-1" : flush ? "mb-0" : "mb-3")
        }
      >
        {title}
      </h2>
      {helper ? <p className="mb-3 text-[13px] text-muted">{helper}</p> : null}
      {children}
    </section>
  );
}
