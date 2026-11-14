"use client";

import type { ReactNode } from "react";
import { nativeHaptic } from "@/lib/native/client";
import { homeCopy } from "@/lib/copy";
import type { VoteValue } from "@/lib/homes/collaborate";
import { cn } from "@/lib/utils";

const votes = ["yes", "maybe", "no"] as const;

const icons: Record<VoteValue, ReactNode> = {
  yes: <path d="M20 6 9 17l-5-5" />,
  maybe: (
    <>
      <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
  no: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
};

// A chosen vote is solid with white text. Maybe uses its dark amber, since white on the bright
// amber is under 4.5:1 at this size.
const chosen: Record<VoteValue, string> = {
  yes: "border-yes bg-yes text-white",
  maybe: "border-maybe-text bg-maybe-text text-white",
  no: "border-no bg-no text-white",
};

const looks = {
  // The list card (docs/mockups/Main.dc.html): 44px, tinted, with an icon.
  card: {
    base: "h-11 gap-1.5 border text-sm font-semibold",
    idle: {
      yes: "border-yes/25 bg-yes-tint/60 text-yes-text hover:bg-yes-tint",
      maybe: "border-maybe/30 bg-maybe-tint/60 text-maybe-text hover:bg-maybe-tint",
      no: "border-no/25 bg-no-tint/60 text-no-text hover:bg-no-tint",
    },
  },
  // The home page vote bar and decision panel (Detail.dc.html): 48px, white until chosen.
  bar: {
    base: "h-12 border-[1.5px] text-[15px] font-[650]",
    idle: {
      yes: "border-line-strong bg-surface text-yes-text hover:bg-yes-tint/60",
      maybe: "border-line-strong bg-surface text-maybe-text hover:bg-maybe-tint/60",
      no: "border-line-strong bg-surface text-no-text hover:bg-no-tint/60",
    },
  },
} as const;

export type VoteButtonsProps = {
  value: VoteValue | null;
  // Pressing the chosen vote again clears it: onVote(null).
  onVote: (vote: VoteValue | null) => void;
  variant: "card" | "bar";
  // While a vote saves: busy, and presses are ignored. Focus stays put (no native disabled).
  pending?: boolean;
  // The group's accessible name.
  label?: string;
  className?: string;
};

// Yes, Maybe, and No as plain toggle buttons (aria-pressed), not a radio group: the chosen vote
// can be pressed again to clear it, which a radio group can't do.
export function VoteButtons({ value, onVote, variant, pending = false, label = homeCopy.yourVote, className }: VoteButtonsProps) {
  const look = looks[variant];
  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={pending || undefined}
      data-slot="vote-buttons"
      className={cn("grid grid-cols-3 gap-2", className)}
    >
      {votes.map((vote) => {
        const pressed = value === vote;
        return (
          <button
            key={vote}
            type="button"
            aria-pressed={pressed}
            aria-disabled={pending || undefined}
            onClick={() => {
              if (pending) return;
              nativeHaptic("light");
              onVote(pressed ? null : vote);
            }}
            className={cn(
              "inline-flex items-center justify-center rounded-control transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand aria-disabled:cursor-progress",
              look.base,
              pressed ? chosen[vote] : look.idle[vote],
            )}
          >
            {variant === "card" ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="size-4 shrink-0"
              >
                {icons[vote]}
              </svg>
            ) : null}
            {homeCopy.vote[vote]}
          </button>
        );
      })}
    </div>
  );
}
