"use client";

import { Check, X } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { listCopy } from "@/lib/copy/list";
import { cn } from "@/lib/utils";

const copy = listCopy.getStarted;

export type GetStartedSteps = { home: boolean; brief: boolean; invite: boolean };

// Dismissal is remembered per search in this browser. Storage can be missing or throw (private
// mode, blocked cookies); then the card just shows again next time.
function storageKey(searchId: string) {
  return `realti:get-started-hidden:${searchId}`;
}

function readHidden(searchId: string) {
  try {
    return window.localStorage.getItem(storageKey(searchId)) === "1";
  } catch {
    return false;
  }
}

function writeHidden(searchId: string) {
  try {
    window.localStorage.setItem(storageKey(searchId), "1");
  } catch {
    // Hidden for this visit only.
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

// The buyer's Get started card (docs/specs/ui-overhaul.md § App frame and navigation): add a
// home, set the brief, invite the household. Each step is checked when done.
export function GetStarted({ searchId, steps }: { searchId: string; steps: GetStartedSteps }) {
  const stored = useSyncExternalStore(
    subscribe,
    () => readHidden(searchId),
    () => false,
  );
  const [hiddenNow, setHiddenNow] = useState(false);
  if (stored || hiddenNow) return null;

  const rows = [
    { key: "home", done: steps.home, href: `/s/${searchId}/homes/new`, ...copy.steps.home },
    { key: "brief", done: steps.brief, href: `/s/${searchId}/criteria`, ...copy.steps.brief },
    { key: "invite", done: steps.invite, href: `/s/${searchId}/members`, ...copy.steps.invite },
  ];

  return (
    <section
      aria-labelledby="get-started-title"
      className="relative rounded-card border border-line bg-surface p-[18px]"
    >
      <h2 id="get-started-title" className="pr-10 font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink">
        {copy.title}
      </h2>
      <p className="mt-1 pr-10 text-sm text-muted">{copy.body}</p>
      <button
        type="button"
        aria-label={copy.hide}
        onClick={() => {
          writeHidden(searchId);
          setHiddenNow(true);
          document.getElementById("homes-title")?.focus();
        }}
        className="absolute top-2 right-2 flex size-11 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-chip hover:text-ink"
      >
        <X aria-hidden="true" className="size-5" />
      </button>
      <ol className="mt-4 flex flex-col gap-3">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums",
                row.done ? "bg-yes-tint text-yes-text" : "bg-brand-tint text-brand",
              )}
            >
              {row.done ? <Check strokeWidth={2.6} className="size-4" /> : index + 1}
            </span>
            <div className="min-w-0">
              <Link
                href={row.href}
                className={cn(
                  "text-[15px] font-semibold",
                  row.done ? "text-muted line-through decoration-muted/60" : "text-brand hover:text-brand-strong",
                )}
              >
                {row.title}
              </Link>
              {row.done ? <span className="sr-only">{copy.done}</span> : null}
              <p className="text-sm text-muted">{row.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
