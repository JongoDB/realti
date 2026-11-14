"use client";

import { MoreHorizontal } from "lucide-react";
import { Slot } from "radix-ui";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { nativeHaptic } from "@/lib/native/client";
import { createTileHold } from "@/lib/tile-hold";
import { cn } from "@/lib/utils";

const TriggerContext = createContext<ReactElement | null | undefined>(undefined);

// Screens put the shared trigger in visual and keyboard order, outside the link.
export function TileMenuTrigger() {
  const trigger = useContext(TriggerContext);
  if (trigger === undefined) throw new Error("TileMenuTrigger must be inside TileMenu");
  return trigger;
}

// The tile remains the article/li supplied by its screen, with no layout wrapper.
export function TileMenu({
  children,
  label,
  items,
  moreRef,
  triggerClassName,
  restoreFocus = true,
  disabled = false,
  onCloseAutoFocus,
}: {
  children: ReactElement;
  label: string;
  items: ReactNode;
  moreRef?: RefObject<HTMLButtonElement | null>;
  triggerClassName?: string;
  restoreFocus?: boolean;
  disabled?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [open, setOpen] = useState(false);
  if (disabled && open) setOpen(false);
  const tile = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [menuElement, setMenuElement] = useState<HTMLDivElement | null>(null);
  const menuRef = useCallback((element: HTMLDivElement | null) => {
    menu.current = element;
    setMenuElement(element);
  }, []);
  const ownMore = useRef<HTMLButtonElement>(null);
  const more = moreRef ?? ownMore;
  const ignoreRelease = useRef(false);
  const outsidePressed = useRef(false);

  useEffect(() => {
    if (open && !disabled) nativeHaptic("medium");
  }, [open, disabled]);

  useEffect(() => {
    if (!open || !menuElement) return;
    // Radix hides the background from assistive technology. Native inert also
    // removes its controls from keyboard and pointer interaction while hidden.
    const background = Array.from(document.querySelectorAll<HTMLElement>('[data-aria-hidden="true"]'))
      .filter((element) => !element.contains(menuElement) && !element.inert && !element.hasAttribute("data-radix-focus-guard"));
    for (const element of background) element.inert = true;
    return () => { for (const element of background) element.inert = false; };
  }, [open, menuElement]);

  useEffect(() => {
    outsidePressed.current = false;
    if (!open || disabled) return;
    function dismiss(event: MouseEvent) {
      if (!outsidePressed.current || event.detail <= 0 || menu.current?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    document.addEventListener("click", dismiss, true);
    return () => document.removeEventListener("click", dismiss, true);
  }, [open, disabled]);

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const released = () => {
      if (!ignoreRelease.current) return;
      frame = requestAnimationFrame(() => {
        if (ignoreRelease.current && menu.current?.dataset.state === "open") menu.current.focus({ preventScroll: true });
      });
    };
    // Finish native touch-release focus changes before restoring the menu. No
    // item is selected, and a fresh press inside the menu keeps its own focus.
    document.addEventListener("pointerup", released, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerup", released, true);
    };
  }, [open]);

  useEffect(() => {
    const element = tile.current;
    if (!element || disabled) return;
    const hold = createTileHold(() => {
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
      if (!hold.consumeClick(event.detail)) return;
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

  const trigger = disabled ? null : (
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
  );

  return (
    <TriggerContext.Provider value={trigger}>
      <DropdownMenu open={!disabled && open} onOpenChange={(next) => {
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
          {children}
        </Slot.Root>
        <DropdownMenuContent
          ref={menuRef}
          align="end"
          collisionPadding={8}
          className="w-60 motion-reduce:animate-none"
          // Unmount on close so the next press reaches the tile underneath the menu.
          style={open ? undefined : { animation: "none" }}
          onPointerDownOutside={(event) => {
            // An exiting menu can still observe the press that reopens it through More.
            // The trigger already toggles the controlled state; don't dismiss it again.
            if (more.current?.contains(event.target as Node)) {
              event.preventDefault();
            } else if (event.detail.originalEvent.button === 0) {
              // Keep the modal in place until its outside click is consumed. Closing
              // on pointerdown would let a delayed touch click reach the page.
              outsidePressed.current = true;
              event.preventDefault();
            }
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
            onCloseAutoFocus?.(event);
            if (!restoreFocus) return;
            // Unmount cleanup defers this callback. A newly opened menu now owns focus.
            if (document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')) return;
            more.current?.focus({ preventScroll: true });
          }}
          onPointerDownCapture={() => {
            ignoreRelease.current = false;
            outsidePressed.current = false;
          }}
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
    </TriggerContext.Provider>
  );
}
