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
  size,
  className,
}: {
  cents: number | null;
  // True when a listing price exists but its site's display is off: "Not on file · Ask your agent".
  // False (or absent) when nobody entered one: "Price not entered".
  hidden?: boolean;
  size: keyof typeof priceSizes;
  className?: string;
}) {
  if (cents == null) {
    return (
      <span data-slot="price-text" className={cn("font-display font-semibold text-muted", missingSizes[size], className)}>
        {hidden ? homeCopy.priceNotOnFile : homeCopy.priceNotEntered}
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
