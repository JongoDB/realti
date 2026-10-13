import { homeCopy } from "@/lib/copy";
import { lotAcresText, statNumber } from "@/lib/homes/stats";
import { cn } from "@/lib/utils";

export type HomeStats = {
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  lotSqft: number | null;
};

// "4 bd  3 ba  3,180 sqft  2.1 ac", each number bold. Missing values are left out, not dashed.
export function StatLine({ beds, baths, sqft, lotSqft, className }: HomeStats & { className?: string }) {
  const units = homeCopy.statUnits;
  const stats = [
    beds != null ? { key: "beds", value: statNumber(beds), unit: units.beds } : null,
    baths != null ? { key: "baths", value: statNumber(baths), unit: units.baths } : null,
    sqft != null ? { key: "sqft", value: statNumber(sqft), unit: units.sqft } : null,
    lotSqft != null ? { key: "lot", value: lotAcresText(lotSqft), unit: units.acres } : null,
  ].filter((stat) => stat !== null);
  if (stats.length === 0) return null;
  return (
    <p data-slot="stat-line" className={cn("flex flex-wrap gap-x-3.5 text-sm text-ink/80", className)}>
      {stats.map((stat) => (
        <span key={stat.key}>
          <b className="font-[650] text-ink tabular-nums">{stat.value}</b> {stat.unit}
        </span>
      ))}
    </p>
  );
}
