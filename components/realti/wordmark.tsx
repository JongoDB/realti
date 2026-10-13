import Link from "next/link";
import { frameCopy } from "@/lib/copy";
import { cn } from "@/lib/utils";

export function Wordmark({ searchId, className }: { searchId?: string | null; className?: string }) {
  return (
    <Link
      href={searchId ? `/s/${searchId}` : "/"}
      aria-label={frameCopy.home}
      className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control", className)}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-6 text-brand"
      >
        <path d="M3 11.5 12 4l9 7.5" />
        <path d="M6.5 10v10h11V10" />
        <rect x={10.2} y={14} width={3.6} height={6} rx={0.8} fill="currentColor" stroke="none" />
      </svg>
      <span className="font-display text-[21px] leading-none font-bold tracking-[-0.03em] text-ink">realti</span>
    </Link>
  );
}
