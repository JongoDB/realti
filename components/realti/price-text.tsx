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
  size,
  className,
}: {
  cents: number | null;
  size: keyof typeof priceSizes;
  className?: string;
}) {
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
