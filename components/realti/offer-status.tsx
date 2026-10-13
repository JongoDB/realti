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

// The contingency chips (docs/mockups/Offers.dc.html): 8px corners, chip gray, and "No
// contingencies" in muted text when there are none.
const chipClass = "inline-flex min-h-[26px] max-w-full items-center rounded-[8px] bg-chip px-2.5 py-0.5 text-[13px] leading-tight font-[550] break-words";

export function OfferChips({ chips, className }: { chips: readonly string[]; className?: string }) {
  return (
    <ul aria-label={offersCopy.contingenciesLabel} className={cn("flex flex-wrap gap-1.5", className)}>
      {chips.length > 0 ? (
        chips.map((chip, index) => (
          // Other contingency is free text and can repeat a named one.
          <li key={`${index}-${chip}`} className={cn(chipClass, "text-ink")}>
            {chip}
          </li>
        ))
      ) : (
        <li className={cn(chipClass, "text-muted")}>{offersCopy.noContingencies}</li>
      )}
    </ul>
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
