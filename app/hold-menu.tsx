"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type HoldAction = {
  label: string;
  href?: string;
  external?: boolean;
  copy?: string;
  danger?: boolean;
  submit?: {
    action: (formData: FormData) => void | Promise<void>;
    fields: Record<string, string>;
  };
};

type HoldMenuProps = {
  as: "li" | "header";
  className: string;
  label: string;
  actions: HoldAction[];
  guide?: string;
  children: ReactNode;
};

const HOLD_MS = 500;
const SLOP = 10;

function supportsPopover() {
  return typeof HTMLElement !== "undefined" && "popover" in HTMLElement.prototype;
}

function subscribeToNothing() {
  return () => {};
}

// True after hydration, false during server render, without a setState-in-effect.
function useMounted() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

export function HoldMenu({ as: Tag, className, label, actions, guide, children }: HoldMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const ateClick = useRef(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const mounted = useMounted();
  const [placement, setPlacement] = useState<"sheet" | "cursor">("cursor");
  const [cursor, setCursor] = useState<CSSProperties>({});

  const portal = mounted && open && !supportsPopover();

  function clearTimer() {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    origin.current = null;
  }

  function place(x: number, y: number) {
    const narrow = window.matchMedia("(max-width: 40rem)").matches;
    if (narrow) {
      setPlacement("sheet");
      setCursor({});
      return;
    }
    const menuWidth = 240;
    const menuHeight = 56 + actions.length * 48;
    let left = x;
    let top = y;
    if (left + menuWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - menuWidth - 8);
    if (top + menuHeight > window.innerHeight - 8) top = Math.max(8, y - menuHeight);
    setPlacement("cursor");
    setCursor({ left, top });
  }

  function openAt(x: number, y: number) {
    clearTimer();
    setNote("");
    place(x, y);
    setOpen(true);
  }

  function close() {
    const panel = panelRef.current;
    if (panel?.matches(":popover-open") && typeof panel.hidePopover === "function") panel.hidePopover();
    panel?.classList.remove("hold-open");
    setOpen(false);
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !open) return;
    const nativePopover = supportsPopover() && typeof panel.showPopover === "function";
    if (nativePopover) {
      try {
        if (!panel.matches(":popover-open")) panel.showPopover();
      } catch {
        panel.classList.add("hold-open");
      }
    } else {
      panel.classList.add("hold-open");
    }
    panel.querySelector<HTMLElement>(".hold-action")?.focus();
    function onToggle(event: Event) {
      if ((event as ToggleEvent).newState === "closed") setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    panel.addEventListener("toggle", onToggle);
    window.addEventListener("keydown", onKey);
    return () => {
      panel.removeEventListener("toggle", onToggle);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, placement, cursor, portal]);

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    if (panelRef.current?.contains(event.target as Node)) return;
    if (timer.current != null) window.clearTimeout(timer.current);
    const x = event.clientX;
    const y = event.clientY;
    const id = event.pointerId;
    origin.current = { x, y, id };
    timer.current = window.setTimeout(() => {
      ateClick.current = true;
      window.setTimeout(() => {
        ateClick.current = false;
      }, 700);
      openAt(x, y);
    }, HOLD_MS);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const start = origin.current;
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (dx * dx + dy * dy > SLOP * SLOP) clearTimer();
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLElement>) {
    if (origin.current && event.pointerId === origin.current.id) clearTimer();
  }

  function onContextMenu(event: React.MouseEvent<HTMLElement>) {
    if (panelRef.current?.contains(event.target as Node)) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    ateClick.current = true;
    window.setTimeout(() => {
      ateClick.current = false;
    }, 700);
    openAt(event.clientX, event.clientY);
  }

  function onClickCapture(event: React.MouseEvent<HTMLElement>) {
    if (!ateClick.current) return;
    if (panelRef.current?.contains(event.target as Node)) return;
    ateClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Copied");
    } catch {
      setNote("Could not copy");
    }
  }

  const sheet = (
    <div
      ref={panelRef}
      className="hold-sheet"
      popover="auto"
      aria-label={label}
      data-placement={placement}
      style={cursor}
    >
      <span className="hold-grab" aria-hidden="true" />
      {actions.map((action) =>
        action.submit != null ? (
          <form key={action.label} action={action.submit.action}>
            {Object.entries(action.submit.fields).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <button type="submit" className={action.danger ? "hold-action danger" : "hold-action"}>
              {action.label}
            </button>
          </form>
        ) : action.copy != null ? (
          <button
            key={action.label}
            type="button"
            className="hold-action"
            data-copy={action.copy}
            onClick={() => void copyText(action.copy ?? "")}
          >
            {action.label}
          </button>
        ) : (
          <a
            key={action.label}
            className="hold-action"
            href={action.href}
            target={action.external ? "_blank" : undefined}
            rel={action.external ? "noopener noreferrer" : undefined}
            onClick={close}
          >
            {action.label}
          </a>
        ),
      )}
      <p className="hold-note" role="status">
        {note}
      </p>
    </div>
  );

  const scrim = (
    <button type="button" className="hold-scrim" aria-label="Close" onClick={close} />
  );

  return (
    <Tag
      className={className}
      data-guide={guide}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={onClickCapture}
    >
      {children}
      {portal ? createPortal(sheet, document.body) : sheet}
      {portal ? createPortal(scrim, document.body) : null}
    </Tag>
  );
}
