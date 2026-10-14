"use client";

import { useLayoutEffect, useRef, useState, type UIEvent } from "react";
import { homeCopy } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import type { GallerySlide } from "@/lib/homes/gallery";
import { cn } from "@/lib/utils";

// The pieces every photo strip shares (docs/specs/listing-gallery.md § Show): the list card, the
// home page's hero, and the full-screen viewer. Each is a horizontal CSS scroll-snap strip, one
// slide per width, so a swipe is the browser's own scroll and nothing jumps while photos load.

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// "Image via Zillow" for a listing photo, "Added by Pat" or "Added by you" for a household one.
export function slideCredit(slide: GallerySlide | undefined, site: string | null): string | null {
  if (!slide) return null;
  if (slide.kind === "listing") return site ? homeCopy.imageCredit(site) : null;
  return slide.addedBy ? detailCopy.addedBy(slide.addedBy) : null;
}

// Photos that failed to load in this page view. Each gallery drops them, so counts and dots
// follow and the next photo moves up.
export function useFailedPhotos() {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const fail = (id: string) => setFailed((list) => (list.includes(id) ? list : [...list, id]));
  return { failed, fail };
}

// The strip's position, and which slides may load yet: the current slide and the ones beside it,
// so on arrival only the current slide and the next one have a src. A slide that got its src keeps
// it. `ids` are the slides shown now: when one of them is dropped, the strip stays on the photo it
// showed, or on the next one when that photo is the one that went. `start` is the slide it opens on;
// the caller scrolls there once the strip is laid out.
export function useSlideStrip(ids: readonly string[], start = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(start);
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  // Where an arrow or a key sent the strip, until it gets there, so pressing twice moves twice.
  const aim = useRef<number | null>(null);
  const last = Math.max(ids.length - 1, 0);
  const index = Math.min(position, last);

  const keep = (at: number) => {
    const add = [ids[at - 1], ids[at], ids[at + 1]].filter((id): id is string => id !== undefined);
    setKept((set) => (add.every((id) => set.has(id)) ? set : new Set([...set, ...add])));
  };

  const key = ids.join(" ");
  const shown = useRef({ key, current: ids[index] ?? null });
  useLayoutEffect(() => {
    const before = shown.current;
    const element = ref.current;
    if (before.key !== key && element && before.current) {
      const at = ids.indexOf(before.current);
      if (at >= 0 && at !== index) element.scrollTo({ left: at * element.clientWidth, behavior: "instant" });
    }
    shown.current = { key, current: ids[index] ?? null };
  });

  function onScroll(event: UIEvent<HTMLElement>) {
    const element = event.currentTarget;
    const width = Math.max(element.clientWidth, 1);
    const next = Math.round(element.scrollLeft / width);
    if (aim.current !== null && Math.abs(element.scrollLeft - aim.current * width) < 2) aim.current = null;
    setPosition(next);
    keep(next);
  }

  // Scrolls to a slide. A step to the next or previous one glides; a longer jump (a thumbnail) and
  // every move under prefers-reduced-motion lands at once, without passing the photos between.
  function go(target: number) {
    const element = ref.current;
    if (!element) return;
    const to = Math.max(0, Math.min(target, last));
    const from = aim.current ?? index;
    const glide = Math.abs(to - from) <= 1 && !prefersReducedMotion();
    keep(to);
    aim.current = glide ? to : null;
    element.scrollTo({ left: to * element.clientWidth, behavior: glide ? "smooth" : "instant" });
    if (!glide) setPosition(to);
  }

  const step = (delta: number) => go((aim.current ?? index) + delta);
  const near = (slide: number) => Math.abs(slide - index) <= 1 || kept.has(ids[slide] ?? "");
  return { ref, index, onScroll, go, step, near };
}

type PhotoProps = {
  slide: GallerySlide;
  // Only near slides load (useSlideStrip near): the rest render without a src until reached.
  load: boolean;
  alt?: string;
  loading?: "eager" | "lazy";
  className?: string;
  onFail: (id: string) => void;
};

// One photo. A plain <img>, never next/image: listing photos are hotlinked from the listing site's
// photo host and never re-hosted (docs/specs/listing-gallery.md § Decisions), and uploaded photos
// are member-gated bytes that next/image would send through its optimizer.
export function SlidePhoto({ slide, load, alt = "", loading = "lazy", className, onFail }: PhotoProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={load ? slide.url : undefined}
      alt={alt}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      // A slide waiting for its src shows nothing, never its alt text.
      className={cn("text-transparent", className)}
      onError={() => onFail(slide.id)}
      // An error before hydration fires no onError, so check a finished image once mounted.
      ref={(image) => {
        if (image?.getAttribute("src") && image.complete && image.naturalWidth === 0) onFail(slide.id);
      }}
    />
  );
}
