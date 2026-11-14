"use client";

import { Button } from "@/components/ui/button";
import { briefCopy } from "@/lib/copy/brief";
import { cn } from "@/lib/utils";

const copy = briefCopy.unsaved;

// The unsaved-changes bar (docs/mockups/Brief.dc.html): ink, floating 12px above the phone tab bar
// (61px tall) or 24px off the bottom on desktop, at most 640px wide there. It is the save form: the
// brief goes in a hidden field as JSON, in its stored shape.
export function UnsavedBar({
  searchId,
  brief,
  changes,
  saved,
  pending,
  error,
  formAction,
  onDiscard,
}: {
  searchId: string;
  brief: string;
  changes: number;
  // false until the first Save brief: the starter scores homes, but nothing is stored yet.
  saved: boolean;
  pending: boolean;
  error: string | null;
  formAction: (formData: FormData) => void;
  onDiscard: () => void;
}) {
  const status = changes > 0 || saved ? copy.changes(changes) : copy.notSaved;
  return (
    <form
      action={formAction}
      aria-label={copy.label}
      data-slot="brief-save-bar"
      className="fixed inset-x-3 bottom-[calc(73px+env(safe-area-inset-bottom))] z-40 flex min-h-15 items-center gap-2 rounded-2xl bg-ink py-2 pr-2 pl-4 text-white shadow-[0_10px_28px_rgb(24_33_43/0.25)] duration-200 ease-out animate-in fade-in-0 slide-in-from-bottom-2 lg:inset-x-auto lg:bottom-6 lg:left-1/2 lg:w-[calc(100%-4rem)] lg:max-w-[640px] lg:-translate-x-1/2"
    >
      <input type="hidden" name="searchId" value={searchId} />
      <input type="hidden" name="brief" value={brief} />
      <p
        aria-live="polite"
        className={cn("min-w-0 flex-1 font-[550]", error ? "line-clamp-2 text-[13px] leading-snug" : "truncate text-sm")}
      >
        {error ?? status}
      </p>
      {changes > 0 ? (
        <button
          type="button"
          onClick={onDiscard}
          className="h-11 shrink-0 rounded-[10px] px-3 text-sm font-semibold text-[#C9D2DA] transition-colors duration-150 hover:text-white focus-visible:outline-white"
        >
          {copy.discard}
        </button>
      ) : null}
      <Button
        type="submit"
        pending={pending}
        className="h-11 shrink-0 rounded-[10px] bg-white px-4 text-sm font-[650] text-ink hover:bg-chip focus-visible:outline-white"
      >
        {copy.save}
      </Button>
    </form>
  );
}
