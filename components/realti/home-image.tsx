"use client";

import { useState, type ReactNode } from "react";
import { homeCopy, listingSiteName } from "@/lib/copy";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";

export type HomeImageProps = {
  // The first uploaded photo. It shows only when the home has no listing photo.
  cover?: string | null;
  // The listing's first photo (homes.image_url), hotlinked and credited. It is the cover.
  imageUrl?: string | null;
  source: Source;
  // Shown on the placeholder.
  street: string;
  // The image is decoration by default; the card's link already names the home.
  alt?: string;
  className?: string;
  // "Image via <site>" on the listing image. Off where the page credits it elsewhere.
  showCredit?: boolean;
  // Listing photos exist but their site's display is off: say so instead of "No photo yet."
  photosHidden?: boolean;
  // Where the viewer can add a photo right here (the home page's Add photos for buyer and
  // partner), the placeholder asks them to. A list card has no such control.
  canAddPhoto?: boolean;
  // Overlays drawn over the image or placeholder: a status pill, a More button.
  children?: ReactNode;
};

export function HouseGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M3 11.5 12 4l9 7.5" />
      <path d="M6.5 10v10h11V10" />
    </svg>
  );
}

function placeholderLine({ hidden, site, canAddPhoto }: { hidden: boolean; site: string | null; canAddPhoto: boolean }) {
  const first = hidden && site ? homeCopy.photosHidden(site) : homeCopy.noPhoto;
  return canAddPhoto ? `${first} ${homeCopy.addPhoto}` : first;
}

// A home's cover (docs/specs/listing-gallery.md § Decisions): the listing's first photo, else the
// household's first uploaded photo, else a placeholder with the street. A plain <img>, never
// next/image, so Realti doesn't re-host the listing site's photo. An image that fails to load falls
// through to the next. The box takes its size from className (a card passes aspect-[16/10]).
export function HomeImage({
  cover,
  imageUrl,
  source,
  street,
  alt = "",
  className,
  showCredit = true,
  canAddPhoto = false,
  photosHidden = false,
  children,
}: HomeImageProps) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const src = [imageUrl, cover].find((url): url is string => Boolean(url) && !failed.includes(url as string)) ?? null;
  const site = listingSiteName(source);
  const credited = showCredit && src != null && src === imageUrl && site != null;

  const fail = (url: string) => setFailed((list) => (list.includes(url) ? list : [...list, url]));

  return (
    <div data-slot="home-image" className={cn("@container relative overflow-hidden bg-line", className)}>
      {src ? (
        // A plain <img> on purpose: next/image would re-host the listing site's photo.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full object-cover"
          onError={() => fail(src)}
          // An error before hydration fires no onError, so check a finished image once mounted.
          ref={(image) => {
            if (image?.complete && image.naturalWidth === 0) fail(src);
          }}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col justify-end p-[18px] text-ink/80 @max-3xs:items-center @max-3xs:justify-center @max-3xs:p-2">
          <HouseGlyph className="size-[34px] shrink-0 text-muted/70" />
          {street ? (
            <span className="mt-2.5 line-clamp-2 font-display text-[30px] leading-[1.1] font-bold tracking-[-0.02em] text-muted @max-xs:text-2xl @max-3xs:hidden">
              {street}
            </span>
          ) : null}
          <span className="mt-1 text-[13px] text-pretty @max-3xs:hidden">
            {placeholderLine({ hidden: photosHidden && site != null, site, canAddPhoto })}
          </span>
        </div>
      )}
      {children}
      {credited ? (
        <span className="absolute right-2.5 bottom-2.5 flex h-[22px] items-center rounded-[6px] bg-ink/75 px-2 text-[11px] font-medium text-white">
          {homeCopy.imageCredit(site)}
        </span>
      ) : null}
    </div>
  );
}
