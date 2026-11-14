"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { selectHomesCopy as copy } from "@/lib/copy/select-homes";
import { errorMessage } from "@/lib/errors";
import type { HomeListItem } from "@/lib/homes/commands";
import { removeHomesAction } from "./homes/actions";

function restoreSelectionFocus(selectButton: RefObject<HTMLButtonElement | null>) {
  requestAnimationFrame(() => {
    const target = selectButton.current ?? document.querySelector<HTMLInputElement>('main input[type="search"]');
    target?.focus();
  });
}

export function useHomeSelection(shown: HomeListItem[], selectButton: RefObject<HTMLButtonElement | null>) {
  const [active, setActive] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Prune at render time so a filter change cannot leave hidden homes selected, even briefly.
  const visible = new Set(shown.map((home) => home.id));
  const selected = ids.filter((id) => visible.has(id));
  if (selected.length !== ids.length) setIds(selected);

  function cancel() {
    setActive(false);
    setIds([]);
    restoreSelectionFocus(selectButton);
  }
  useEffect(() => {
    if (!active) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      setActive(false);
      setIds([]);
      restoreSelectionFocus(selectButton);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active, selectButton]);

  return {
    active, selected, focusId, confirming, setConfirming, cancel,
    focused() { setFocusId(null); },
    enter(id?: string) {
      setIds(id ? [id] : []);
      setFocusId(id ?? shown[0]?.id ?? null);
      setActive(true);
    },
    toggle(id: string) { setIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]); },
    toggleAll() { setIds(selected.length === shown.length ? [] : shown.map((home) => home.id)); },
    finish() { setActive(false); setIds([]); },
  };
}

type Selection = ReturnType<typeof useHomeSelection>;

export function HomeSelectionBar({ searchId, shown, selection }: { searchId: string; shown: HomeListItem[]; selection: Selection }) {
  const removeButton = useRef<HTMLButtonElement>(null);
  const succeeded = useRef(false);
  const selected = shown.filter((home) => selection.selected.includes(home.id));
  const kept = selected.filter((home) => !home.canRemove).length;
  const removable = selected.length - kept;

  async function remove() {
    let result;
    try {
      result = await removeHomesAction(searchId, selection.selected);
    } catch {
      toast.error(copy.uncertain);
      throw new Error("unconfirmed_removal");
    }
    if (!result.ok) {
      toast.error(result.code === "remove_failed" ? copy.failed(selected.length) : errorMessage(result.code));
      throw new Error("removal_refused");
    }
    toast(copy.result(result));
    succeeded.current = true;
    // Keep the dialog mounted through its close autofocus; it returns focus to the heading.
  }

  return (
    <>
      <div data-slot="home-select-bar" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] lg:inset-x-auto lg:bottom-6 lg:left-[max(32px,calc((100vw-1280px)/2+32px))] lg:w-[calc(min(100vw,1280px)-392px)] lg:flex lg:items-center lg:gap-4 lg:rounded-card lg:border lg:shadow-float">
        <div className="flex items-center justify-between gap-2 lg:flex-1">
          <p role="status" aria-live="polite" className="text-sm font-semibold text-ink tabular-nums">{copy.selected(selected.length)}</p>
          <Button variant="ghost" className="px-2 text-sm" onClick={selection.toggleAll} disabled={!shown.length}>
            {shown.length > 0 && selected.length === shown.length ? copy.clear : copy.selectAll}
          </Button>
        </div>
        <div className="mt-1 flex gap-2 lg:mt-0">
          <Button variant="secondary" className="flex-1 lg:flex-none" onClick={selection.cancel}>{copy.cancel}</Button>
          <Button ref={removeButton} variant="destructive" className="flex-1 border border-no-text lg:flex-none" disabled={!selected.length} onClick={() => selection.setConfirming(true)}>{copy.remove}</Button>
        </div>
      </div>
      <ConfirmDialog
        open={selection.confirming}
        onOpenChange={(open) => {
          selection.setConfirming(open);
          if (!open && succeeded.current) selection.finish();
        }}
        title={copy.title(removable)}
        body={<>{copy.body(removable)}{kept > 0 ? <span className="mt-2 block">{copy.kept(kept, removable)}</span> : null}</>}
        confirmLabel={copy.confirm(removable)}
        confirmDisabled={removable === 0}
        onConfirm={remove}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (succeeded.current) document.getElementById("homes-title")?.focus();
          else removeButton.current?.focus();
        }}
      />
    </>
  );
}
