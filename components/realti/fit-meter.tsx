import type { Fit } from "@/lib/brief/score";
import { homeCopy } from "@/lib/copy";
import { cn } from "@/lib/utils";

// One segment per brief rule: passed (green), then unknown (gray), then failed (red), and the
// label that says it in words. The segments are decoration; the label carries the meaning.
export function FitMeter({ fit, className }: { fit: Fit | null; className?: string }) {
  if (!fit) return null;
  const segments = [
    ...Array.from({ length: fit.pass }, () => "bg-yes"),
    ...Array.from({ length: fit.unknown }, () => "bg-unknown"),
    ...Array.from({ length: fit.fail }, () => "bg-no"),
  ];
  const tone = fit.fail > 0 ? "text-no-text" : fit.unknown > 0 ? "text-muted" : "text-yes-text";
  return (
    <div data-slot="fit-meter" className={cn("flex shrink-0 flex-col items-end gap-[5px] pt-[5px]", className)}>
      <span aria-hidden="true" className="flex gap-[3px]">
        {segments.map((color, index) => (
          <span key={index} className={cn("h-1.5 w-[9px] min-w-0.5 shrink rounded-[2px]", color)} />
        ))}
      </span>
      <span className={cn("text-xs font-semibold whitespace-nowrap", tone)}>{homeCopy.fit(fit)}</span>
    </div>
  );
}
