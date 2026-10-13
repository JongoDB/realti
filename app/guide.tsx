"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { guidePath, guideSteps } from "@/lib/guide";
import type { Role } from "@/lib/authz";

function storageKey(searchId: string, role: Role) {
  return `realti-guide:${searchId}:${role}`;
}

export function Guide({ searchId, role }: { searchId: string; role: Role }) {
  const steps = guideSteps(role);
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focused = useRef<string | null>(null);
  const started = useRef(false);

  // The guide syncs from the URL and localStorage on navigation. It is removed in
  // the next PR (docs/specs/ui-overhaul.md), so this rule is waived here only.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const guide = new URLSearchParams(window.location.search).get("guide");
    const key = storageKey(searchId, role);
    if (guide === "off") {
      localStorage.setItem(key, "done");
      setOpen(false);
      started.current = true;
      return;
    }
    if (guide && /^\d+$/.test(guide)) {
      const step = Number(guide);
      if (step >= 1 && step <= steps.length) {
        setIndex(step - 1);
        setOpen(true);
        started.current = true;
        return;
      }
    }
    if (localStorage.getItem(key) === "done") {
      setOpen(false);
      started.current = true;
      return;
    }
    if (!started.current) {
      setIndex(0);
      setOpen(true);
      started.current = true;
    }
  }, [pathname, role, searchId, steps.length]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    const marked = document.querySelectorAll("[data-guide-current]");
    for (const node of marked) node.removeAttribute("data-guide-current");
    if (!open) {
      focused.current = null;
      return;
    }
    const target = steps[index]?.target;
    const node = target ? document.querySelector(`[data-guide="${target}"]`) : null;
    if (node instanceof HTMLElement) {
      node.setAttribute("data-guide-current", "true");
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    const mark = String(index);
    if (focused.current !== mark) {
      focused.current = mark;
      titleRef.current?.focus();
    }
  }, [index, open, pathname, steps]);

  function go(next: number) {
    const step = steps[next];
    if (!step) return;
    const dest = guidePath(searchId, step);
    const params = new URLSearchParams(pathname === dest ? window.location.search : "");
    params.set("guide", String(next + 1));
    setIndex(next);
    setOpen(true);
    router.push(`${dest}?${params.toString()}`);
  }

  function close() {
    localStorage.setItem(storageKey(searchId, role), "done");
    const params = new URLSearchParams(window.location.search);
    params.delete("guide");
    const query = params.toString();
    setOpen(false);
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  if (!open) {
    return (
      <div className="guide-bar">
        <button
          type="button"
          className="guide-replay"
          onClick={() => {
            localStorage.removeItem(storageKey(searchId, role));
            go(0);
          }}
        >
          Guide
        </button>
      </div>
    );
  }

  const step = steps[index];
  if (!step) return null;
  const last = index === steps.length - 1;

  return (
    <section className="guide" aria-labelledby="guide-title">
      <p className="kicker">
        Step {index + 1} of {steps.length}
      </p>
      <h2 id="guide-title" tabIndex={-1} ref={titleRef}>
        {step.title}
      </h2>
      <p>{step.body}</p>
      <div className="guide-actions">
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0}>
          Back
        </button>
        <button type="button" className="primary" onClick={() => (last ? close() : go(index + 1))}>
          {last ? "Done" : "Next"}
        </button>
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
    </section>
  );
}
