import { offersCopy } from "@/lib/copy/rest";
import type { OfferPill, OfferPillTone, OfferStep } from "@/lib/offers/status-view";
import { cn } from "@/lib/utils";

// docs/mockups/Offers.dc.html: Waiting is the brand tint and Draft the chip gray. Confirmed is
// solid brand and Withdrawn is gray: green, amber, and red mean votes and fit only. The words
// carry the state; the fill only repeats it.
const pillTones: Record<OfferPillTone, string> = {
  draft: "bg-chip text-[#47505b]",
  waiting: "bg-brand-tint text-brand",
  confirmed: "bg-brand text-white",
  withdrawn: "bg-chip text-muted",
};

export function OfferStatusPill({ pill, className }: { pill: OfferPill; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-xs font-[650] whitespace-nowrap",
        pillTones[pill.tone],
        className,
      )}
    >
      <span className="truncate">{pill.label}</span>
    </span>
  );
}

// The three-step progress line. A withdrawn request keeps its line, in gray.
export function OfferProgress({ steps, ended, className }: { steps: OfferStep[]; ended: boolean; className?: string }) {
  return (
    <ol aria-label={offersCopy.progress} className={cn("grid grid-cols-3 gap-1.5", className)}>
      {steps.map((step) => {
        const done = step.date != null;
        return (
          <li key={step.label} className="min-w-0">
            <div aria-hidden="true" className={cn("h-1 rounded-full", done ? (ended ? "bg-muted" : "bg-brand") : "bg-line-strong")} />
            <p className={cn("mt-1.5 text-xs leading-4 font-semibold", done ? "text-ink" : "text-muted")}>{step.label}</p>
            <p className="text-xs leading-4 text-muted">{step.date ?? offersCopy.notYet}</p>
          </li>
        );
      })}
    </ol>
  );
}
