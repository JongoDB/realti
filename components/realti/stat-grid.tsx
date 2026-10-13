import { homeCopy } from "@/lib/copy";
import { lotAcresText, statNumber } from "@/lib/homes/stats";
import { cn } from "@/lib/utils";
import type { HomeStats } from "./stat-line";

// The home page's number-over-label stats (docs/mockups/Detail.dc.html, DesktopDetail.dc.html):
// four columns on phone, a wrapping row on desktop, where year built joins them.
export function StatGrid({
  beds,
  baths,
  sqft,
  lotSqft,
  yearBuilt,
  className,
}: HomeStats & { yearBuilt?: number | null; className?: string }) {
  const labels = homeCopy.statLabels;
  const acres = lotSqft != null ? lotAcresText(lotSqft) : null;
  const stats = [
    beds != null ? { key: "beds", value: statNumber(beds), label: labels.beds(beds) } : null,
    baths != null ? { key: "baths", value: statNumber(baths), label: labels.baths(baths) } : null,
    sqft != null ? { key: "sqft", value: statNumber(sqft), label: labels.sqft } : null,
    acres != null ? { key: "acres", value: acres, label: labels.acres(acres) } : null,
    yearBuilt != null ? { key: "built", value: String(yearBuilt), label: labels.built, desktopOnly: true } : null,
  ].filter((stat) => stat !== null);
  if (stats.length === 0) return null;
  return (
    <dl data-slot="stat-grid" className={cn("grid grid-cols-4 gap-2 lg:flex lg:flex-wrap lg:gap-8", className)}>
      {stats.map((stat) => (
        <div key={stat.key} className={cn("flex flex-col-reverse", "desktopOnly" in stat && "max-lg:hidden")}>
          <dt className="text-xs text-muted lg:text-[13px]">{stat.label}</dt>
          <dd className="text-[19px] leading-snug font-[650] tabular-nums lg:text-[22px]">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}
