"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { HomeImage, HouseGlyph } from "@/components/realti/home-image";
import { SlidePhoto, slideCredit, useFailedPhotos, useSlideStrip } from "@/components/realti/slide-strip";
import { homeCopy, listingSiteName } from "@/lib/copy";
import type { GallerySlide } from "@/lib/homes/gallery";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";

// A tap that moved further than this was a swipe, not a tap.
const tapSlop = 10;
const maxDots = 5;
// One dot's cell: a 6px dot and 4px of air.
const dotStep = 10;

// The previous and next buttons: hover-capable pointers only, shown while the card is hovered or
// holds keyboard focus. The keyboard steps with the arrow keys on the strip instead, so the buttons
// add no tab stops.
const arrow =
  "absolute top-1/2 z-[1] hidden size-8 -translate-y-1/2 items-center justify-center rounded-full bg-surface/95 text-ink shadow-[0_1px_4px_rgb(24_33_43/0.22)] transition-[opacity,background-color] duration-150 hover:bg-surface [@media(hover:hover)]:flex [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:group-focus-within/card:opacity-100";

// The dots under a card's photo: at most 5, the current one solid. With more slides the window
// slides along so the current dot shows, and an end dot shrinks while slides lie beyond it. On the
// light See all panel they turn dark.
function Dots({ count, index, dark }: { count: number; index: number; dark: boolean }) {
  if (count < 2) return null;
  const shown = Math.min(count, maxDots);
  const start = Math.max(0, Math.min(index - Math.floor(maxDots / 2), count - shown));
  const scale = (dot: number) => {
    if (dot < start || dot >= start + shown) return "scale-0";
    if ((dot === start && start > 0) || (dot === start + shown - 1 && start + shown < count)) return "scale-[0.6]";
    return "scale-100";
  };
  return (
    <div
      aria-hidden="true"
      data-slot="photo-dots"
      className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 overflow-hidden"
      style={{ width: shown * dotStep }}
    >
      <div
        className="flex transition-transform duration-200 ease-out-soft motion-reduce:transition-none"
        style={{ transform: `translateX(${-start * dotStep}px)` }}
      >
        {Array.from({ length: count }, (_, dot) => (
          <span key={dot} className="flex h-1.5 shrink-0 items-center justify-center" style={{ width: dotStep }}>
            <span
              data-current={dot === index || undefined}
              className={cn(
                "size-1.5 rounded-full transition-[transform,background-color] duration-200 motion-reduce:transition-none",
                dark ? "bg-ink/25" : "bg-white/55 shadow-[0_0_2px_rgb(24_33_43/0.5)]",
                dot === index && (dark ? "bg-ink/80" : "bg-white"),
                scale(dot),
              )}
            />
          </span>
        ))}
      </div>
    </div>
  );
}

export type CardPhotosProps = {
  // At most 12, listing photos first (lib/homes/gallery.ts cardGallery).
  slides: GallerySlide[];
  // How many photos the home has in all. More than the slides adds the See all panel.
  total: number;
  street: string;
  source: Source;
  // The home page, for the See all panel.
  href: string;
  // A tap on a photo opens the home, as the card does.
  onOpen: (event: MouseEvent) => void;
  // The first two cards load their cover at once; the rest wait until they near the screen.
  priority?: boolean;
  // Changes when the list re-sorts or filters, which puts the strip back on the cover.
  resetKey?: string;
  // Listing photos exist but their site's display is off (RLT-82a-2).
  photosHidden?: boolean;
  className?: string;
  // Overlays over the photo, such as the status pill. They let swipes through.
  children?: ReactNode;
};

// A list card's photos (docs/specs/listing-gallery.md § Homes list cards): a horizontal scroll-snap
// strip of up to 12 photos and, for a home with more, a See all panel that opens it. A swipe
// changes the photo and a vertical drag scrolls the page; a tap opens the home. Hover-capable
// pointers get previous and next buttons, which also show while the card holds keyboard focus. The
// strip is one tab stop, and the Left and Right keys step through it.
export function CardPhotos({ slides, total, street, source, href, onOpen, priority = false, resetKey, photosHidden = false, className, children }: CardPhotosProps) {
  const { failed, fail } = useFailedPhotos();
  const shown = slides.filter((slide) => !failed.includes(slide.id));
  // Photos left in the gallery: a failed one is gone for this page view.
  const count = Math.max(shown.length, total - (slides.length - shown.length));
  const more = count > shown.length && shown.length > 0;
  const positions = shown.length + (more ? 1 : 0);
  const ids = more ? [...shown.map((slide) => slide.id), "see-all"] : shown.map((slide) => slide.id);
  const { ref, index, onScroll, step, near } = useSlideStrip(ids);
  const site = listingSiteName(source);
  const credit = slideCredit(shown[index], site);
  const pressed = useRef<{ x: number; y: number } | null>(null);

  // A re-sort or a filter shows each card from its cover again.
  const sortedAs = useRef(resetKey);
  useEffect(() => {
    if (sortedAs.current === resetKey) return;
    sortedAs.current = resetKey;
    ref.current?.scrollTo({ left: 0, behavior: "instant" });
  }, [resetKey, ref]);

  if (shown.length === 0) {
    return (
      <HomeImage source={source} street={street} photosHidden={photosHidden} className={className}>
        {children}
      </HomeImage>
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  }

  function click(event: MouseEvent<HTMLDivElement>) {
    // The See all panel is a link of its own.
    if ((event.target as Element).closest("a")) return;
    const start = pressed.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > tapSlop) return;
    onOpen(event);
  }

  return (
    <div data-slot="home-image" className={cn("@container relative z-[1] overflow-hidden bg-line", className)}>
      <div
        ref={ref}
        data-slot="photo-strip"
        role="group"
        aria-label={homeCopy.photosOf(street)}
        tabIndex={positions > 1 ? 0 : undefined}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY };
        }}
        onClick={click}
        onAuxClick={(event) => {
          if (event.button === 1 && !(event.target as Element).closest("a")) onOpen(event);
        }}
        className="peer/strip absolute inset-0 flex cursor-pointer snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] focus-visible:outline-none [&::-webkit-scrollbar]:hidden"
      >
        {shown.map((slide, position) => (
          <div key={slide.id} className="relative size-full shrink-0 snap-start snap-always">
            <SlidePhoto
              slide={slide}
              load={near(position)}
              alt={homeCopy.photoAlt(street, position + 1, count)}
              loading={position === 0 ? (priority ? "eager" : "lazy") : "lazy"}
              className="absolute inset-0 size-full object-cover"
              onFail={fail}
            />
          </div>
        ))}
        {more ? (
          <Link
            href={href}
            // The card's own link already opens the home from the keyboard.
            tabIndex={-1}
            aria-label={homeCopy.seeAllPhotosOf(count, street)}
            data-slot="see-all-photos"
            className="relative flex size-full shrink-0 snap-start snap-always flex-col items-center justify-center gap-2.5 bg-ground text-ink no-underline"
          >
            <HouseGlyph className="size-9 text-muted/80" />
            <span className="flex items-center gap-1 text-[15px] font-semibold">
              {homeCopy.seeAllPhotos(count)}
              <ChevronRight aria-hidden="true" className="size-4" strokeWidth={2.4} />
            </span>
          </Link>
        ) : null}
      </div>
      {/* The strip's focus ring, drawn over the photo: brand inside white, visible on any photo. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] hidden shadow-[inset_0_0_0_3px_var(--color-brand),inset_0_0_0_5px_white] peer-focus-visible/strip:block"
      />
      <div className="pointer-events-none">{children}</div>
      {credit ? (
        <span className="pointer-events-none absolute right-2.5 bottom-2.5 flex h-[22px] items-center rounded-[6px] bg-ink/75 px-2 text-[11px] font-medium text-white">
          {credit}
        </span>
      ) : null}
      <Dots count={positions} index={index} dark={more && index === positions - 1} />
      {positions > 1 ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label={homeCopy.previousPhoto}
            // A click keeps focus where it was, so the buttons fade once the pointer leaves.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => step(-1)}
            className={cn(arrow, "left-2.5", index === 0 && "[@media(hover:hover)]:hidden")}
          >
            <ChevronLeft aria-hidden="true" className="size-[18px]" strokeWidth={2.4} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={homeCopy.nextPhoto}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => step(1)}
            className={cn(arrow, "right-2.5", index >= positions - 1 && "[@media(hover:hover)]:hidden")}
          >
            <ChevronRight aria-hidden="true" className="size-[18px]" strokeWidth={2.4} />
          </button>
        </>
      ) : null}
    </div>
  );
}
