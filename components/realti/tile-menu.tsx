"use client";

import { MoreHorizontal } from "lucide-react";
import { Slot } from "radix-ui";
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createTileHold } from "@/lib/tile-hold";
import { cn } from "@/lib/utils";

// The tile remains the article/li supplied by its screen. Slottable adds More as its last
// child, outside the stretched link, without adding a layout or semantic wrapper.
export function TileMenu({
  children,
  label,
  items,
  moreRef,
  triggerClassName,
  restoreFocus = true,
  disabled = false,
}: {
  children: ReactElement;
  label: string;
  items: ReactNode;
  moreRef?: RefObject<HTMLButtonElement | null>;
  triggerClassName?: string;
  restoreFocus?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tile = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const ownMore = useRef<HTMLButtonElement>(null);
  const more = moreRef ?? ownMore;
  const ignoreRelease = useRef(false);

  useEffect(() => {
    const element = tile.current;
    if (!element || disabled) return;
    const hold = createTileHold(() => {
      // Native shells can add their haptic here. Web has no haptic.
      ignoreRelease.current = true;
      setOpen(true);
    });
    const move = (event: PointerEvent) => hold.pointerMove(event);
    const second = (event: PointerEvent) => hold.pointerDown({ ...sample(event), excluded: true });
    const finish = (event: PointerEvent) => {
      hold.pointerUp(event.pointerId);
      detach();
    };
    const cancel = () => {
      hold.cancel();
      detach();
    };
    function detach() {
      document.removeEventListener("pointerdown", second, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("scroll", cancel, true);
    }
    function sample(event: PointerEvent) {
      return {
        pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY,
      };
    }
    function down(event: PointerEvent) {
      const excluded = event.target instanceof Element && Boolean(event.target.closest("button, input, select, textarea, [role=button], [contenteditable=true]"));
      ignoreRelease.current = false;
      hold.pointerDown({ ...sample(event), excluded });
      if (excluded || !event.isPrimary || !["touch", "pen"].includes(event.pointerType)) return;
      document.addEventListener("pointerdown", second, true);
      document.addEventListener("pointermove", move, true);
      document.addEventListener("pointerup", finish, true);
      document.addEventListener("pointercancel", cancel, true);
      window.addEventListener("scroll", cancel, true);
    }
    function click(event: MouseEvent) {
      if (!hold.consumeClick()) return;
      event.preventDefault();
      event.stopPropagation();
    }
    element.addEventListener("pointerdown", down, true);
    element.addEventListener("click", click, true);
    return () => {
      detach();
      hold.dispose();
      element.removeEventListener("pointerdown", down, true);
      element.removeEventListener("click", click, true);
    };
  }, [disabled]);

  return (
    <DropdownMenu modal={false} open={!disabled && open} onOpenChange={(next) => {
      if (next) ignoreRelease.current = true;
      setOpen(next);
    }}>
      <Slot.Root
        ref={tile}
        className={disabled ? undefined : "[@media(any-pointer:coarse)]:select-none [-webkit-touch-callout:none]"}
        onContextMenu={(event) => {
          if (disabled || event.shiftKey) return;
          event.preventDefault();
          // Android may follow our timer with contextmenu. Opening twice is a no-op.
          ignoreRelease.current = true;
          setOpen(true);
        }}
      >
        <Slot.Slottable>{children}</Slot.Slottable>
        {disabled ? null : (
          <DropdownMenuTrigger asChild>
            <button
              ref={more}
              type="button"
              aria-label={label}
              className={cn("relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-chip focus-visible:outline-offset-[-2px]", triggerClassName)}
            >
              <span className="flex size-8 items-center justify-center rounded-full bg-surface/95 text-ink">
                <MoreHorizontal aria-hidden="true" className="size-[18px]" />
              </span>
            </button>
          </DropdownMenuTrigger>
        )}
      </Slot.Root>
      <DropdownMenuContent
        ref={menu}
        align="end"
        collisionPadding={8}
        className="w-60 motion-reduce:animate-none"
        // Unmount on close so the next press reaches the tile underneath the menu.
        style={open ? undefined : { animation: "none" }}
        onPointerDownOutside={(event) => {
          // An exiting menu can still observe the press that reopens it through More.
          // The trigger already toggles the controlled state; don't dismiss it again.
          if (more.current?.contains(event.target as Node)) event.preventDefault();
        }}
        onFocusOutside={(event) => {
          // A held link may receive native focus on release. It must not dismiss the menu.
          if (ignoreRelease.current && tile.current?.contains(event.target as Node)) {
            event.preventDefault();
            menu.current?.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!restoreFocus) return;
          // Unmount cleanup defers this callback. A newly opened menu now owns focus.
          if (document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')) return;
          more.current?.focus({ preventScroll: true });
        }}
        onPointerDownCapture={() => { ignoreRelease.current = false; }}
        onPointerUpCapture={(event) => {
          if (!ignoreRelease.current) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onClickCapture={(event) => {
          if (!ignoreRelease.current || event.detail === 0) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
