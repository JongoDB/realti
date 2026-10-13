import { Badge } from "@/components/ui/badge";
import { statusPhrase } from "@/lib/criteria/format";
import { cn } from "@/lib/utils";

type Tone = "yes" | "maybe" | "no" | "neutral";

// For sale reads green, the in-between states amber, sold red, and the rest neutral. The phrase
// always carries the meaning; the dot only repeats it.
const tones: Record<string, Tone> = {
  active: "yes",
  pending: "maybe",
  contingent: "maybe",
  sold: "no",
  off_market: "neutral",
  unsure: "neutral",
};

// A listing status with a colored dot. "overlay" is the white pill on a card image
// (docs/mockups/Main.dc.html); "tinted" is the home page's pill (Detail.dc.html).
export function StatusPill({
  status,
  variant = "overlay",
  className,
}: {
  status: string | null;
  variant?: "overlay" | "tinted";
  className?: string;
}) {
  if (!status) return null;
  const tone = tones[status] ?? "neutral";
  return (
    <Badge
      variant={tone}
      dot
      data-slot="status-pill"
      className={cn(
        "h-[26px] px-2.5",
        variant === "overlay" ? "bg-surface/95 font-semibold text-ink" : "font-[650]",
        className,
      )}
    >
      {statusPhrase(status)}
    </Badge>
  );
}
