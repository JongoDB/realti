import Link from "next/link";
import { homeCopy } from "@/lib/copy";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// card: the list card (26px). detail: the phone home page (36px). panel: the desktop decision panel (40px).
const priceSizes = {
  card: "text-[26px] leading-[1.1] tracking-[-0.025em]",
  detail: "text-4xl leading-none tracking-[-0.03em]",
  panel: "text-[40px] leading-none tracking-[-0.03em]",
} as const;

const missingSizes = {
  card: "text-[19px] leading-[1.5]",
  detail: "text-[22px] leading-tight",
  panel: "text-[26px] leading-tight",
} as const;

export function PriceText({
  cents,
  hidden = false,
  agentHref = null,
  size,
  className,
}: {
  cents: number | null;
  // True when a listing price exists but its site's display is off: "Not on file · Ask your agent".
  // False (or absent) when nobody entered one: "Price not entered".
  hidden?: boolean;
  // People, when the search has a buyer's agent: only "Ask your agent" links there (Darlene, #115).
  agentHref?: string | null;
  size: keyof typeof priceSizes;
  className?: string;
}) {
  if (cents == null && hidden) {
    // Read aloud as "Not on file. Ask your agent": the middle dot is hidden from screen readers and a
    // full stop is read in its place. "Ask your agent" stays on one line so "agent" never wraps alone.
    return (
      <span data-slot="price-text" className={cn("font-display font-semibold text-muted", missingSizes[size], className)}>
        {homeCopy.notOnFile}
        <span aria-hidden="true"> · </span>
        <span className="sr-only">. </span>
        {agentHref ? (
          <Link
            href={agentHref}
            className="relative z-10 whitespace-nowrap text-brand-strong underline decoration-1 underline-offset-2 hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {homeCopy.askYourAgent}
          </Link>
        ) : (
          <span className="whitespace-nowrap">{homeCopy.askYourAgent}</span>
        )}
      </span>
    );
  }
  if (cents == null) {
    return (
      <span data-slot="price-text" className={cn("font-display font-semibold text-muted", missingSizes[size], className)}>
        {homeCopy.priceNotEntered}
      </span>
    );
  }
  return (
    <span
      data-slot="price-text"
      className={cn("font-display font-bold text-ink tabular-nums", priceSizes[size], className)}
    >
      {formatMoney(cents)}
    </span>
  );
}
