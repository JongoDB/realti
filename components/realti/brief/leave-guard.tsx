"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { briefCopy } from "@/lib/copy/brief";

const copy = briefCopy.leave;

// Which link click leaves this page for another one in the app. Modified clicks open a new tab,
// and other sites, downloads, and new windows are left to the browser (beforeunload covers a
// page that unloads).
function leavingLink(event: MouseEvent): HTMLAnchorElement | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return link;
}

// "Leaving the page with unsaved changes asks first" (spec § Brief). A reload, a closed tab, or
// another site gets the browser's beforeunload prompt. A link inside the app is held in the capture
// phase, before Next's Link sees the click (it skips a click whose default is prevented), and asks
// in a dialog; Leave clicks the same link again.
export function LeaveGuard({ changes }: { changes: number }) {
  const [open, setOpen] = useState(false);
  const held = useRef<HTMLAnchorElement | null>(null);
  const leaving = useRef(false);
  const active = changes > 0;

  useEffect(() => {
    if (!active) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (leaving.current) return;
      event.preventDefault();
      // Older browsers ask only when returnValue is set.
      event.returnValue = "";
    }
    function onClick(event: MouseEvent) {
      if (leaving.current) return;
      const link = leavingLink(event);
      if (!link) return;
      event.preventDefault();
      held.current = link;
      setOpen(true);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);

  function leave() {
    const link = held.current;
    held.current = null;
    if (!link) return;
    leaving.current = true;
    // The link may be gone (a menu that closed on the click); then load its page directly.
    if (link.isConnected) link.click();
    else window.location.assign(link.href);
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Keep editing: back to the link that was clicked.
        const link = held.current;
        if (!next && link) {
          held.current = null;
          window.setTimeout(() => link.focus(), 0);
        }
      }}
      title={copy.title}
      body={copy.body(changes)}
      confirmLabel={copy.confirm}
      cancelLabel={copy.cancel}
      onConfirm={leave}
    />
  );
}
