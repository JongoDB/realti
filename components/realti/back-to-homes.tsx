"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { cameFromList, leftHome, listHref } from "@/lib/homes/back-to-list";

// ← Back to homes (docs/specs/home-list.md § Back to the list, RLT-192). Still a real link, so it
// works before JavaScript and a middle-click opens a tab; a plain click goes back in history when
// this home was opened from the list in this tab, so the browser restores the list's scroll.
const noSubscription = () => () => {};

export function BackToHomes({ searchId, homeId, label, className, children }: { searchId: string; homeId: string; label: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  // The server and the first paint use the plain list; the browser then reads this tab's list URL.
  const href = useSyncExternalStore(noSubscription, () => listHref(searchId), () => `/s/${searchId}`);
  const goingBack = useRef(false);
  useEffect(() => {
    return () => {
      // React's development double-mount runs this cleanup and remounts at once, so only count it
      // as leaving when no Back to homes link is on the page a moment later.
      if (goingBack.current) return;
      window.setTimeout(() => {
        if (!document.querySelector("[data-back-to-homes]")) leftHome();
      }, 0);
    };
  }, [searchId]);

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!cameFromList(searchId, homeId)) return;
    event.preventDefault();
    goingBack.current = true;
    leftHome();
    router.back();
  }
  return (
    <Link href={href} aria-label={label} className={className} onClick={onClick} data-back-to-homes="">
      {children}
    </Link>
  );
}
