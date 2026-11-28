"use client";

import { ChevronLeft, ChevronRight, ExternalLink, ImagePlus, LayoutGrid, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { HomeImage } from "@/components/realti/home-image";
import { SlidePhoto, prefersReducedMotion, slideCredit, useFailedPhotos, useSlideStrip } from "@/components/realti/slide-strip";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { homeCopy, photoHelper } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage } from "@/lib/errors";
import type { GallerySlide } from "@/lib/homes/gallery";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { removePhotoAction } from "./actions";
import { MoreMenu, ShareButton, roundButton } from "./home-actions";
import { uploadPhotos } from "./photo-upload";

// Listing photos first, in the site's order, then uploaded photos in position order
// (docs/specs/listing-gallery.md § Decisions; lib/homes/gallery.ts).
export type Slide = GallerySlide;

type GalleryProps = {
  searchId: string;
  homeId: string;
  street: string;
  source: Source;
  // "Zillow", for "Image via Zillow" and "View on Zillow"; null for a plain link.
  site: string | null;
  // The listing page the household saved, for View on <site>.
  sourceUrl: string;
  slides: Slide[];
  // Buyer and partner: Add photos.
  canManage: boolean;
  // Listing photos exist but their site's display is off (RLT-82a-2).
  photosHidden?: boolean;
  canRemove: boolean;
  openLabel: string;
  openHref: string;
  address: string | null;
};

const pill = "flex h-6 items-center rounded-full bg-ink/74 px-[9px] text-white";
const credit = "pointer-events-none flex h-6 items-center rounded-[6px] bg-ink/74 px-[9px] text-white";
// A white button on a photo (DesktopDetail.dc.html: All 4 photos).
const photoButton =
  "flex h-10 items-center gap-2 rounded-[10px] bg-surface/95 px-3.5 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-surface";
// The viewer's previous and next buttons, on hover-capable pointers only.
const viewerArrow =
  "absolute top-1/2 z-[1] hidden size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/14 text-white backdrop-blur-sm transition-colors duration-150 hover:bg-white/24 focus-visible:outline-white [@media(hover:hover)]:flex";

function BackArrow({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </svg>
  );
}

// The Back gesture closes the viewer, as it closes a sheet (spec § Accessibility).
function useBackCloses(open: boolean, close: () => void) {
  const onBack = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const marker = `realti-photos-${Date.now()}`;
    window.history.pushState({ realtiPhotos: marker }, "");
    let popped = false;
    const onPopState = () => {
      popped = true;
      onBack();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      const state = window.history.state as { realtiPhotos?: string } | null;
      if (!popped && state?.realtiPhotos === marker) window.history.back();
    };
  }, [open]);
}

type ViewerProps = {
  searchId: string;
  homeId: string;
  slides: Slide[];
  site: string | null;
  sourceUrl: string;
  canManage: boolean;
  photosHidden?: boolean;
  onClose: () => void;
  onFail: (id: string) => void;
};

// The full-screen viewer (docs/specs/listing-gallery.md § Home page, Viewer). It stays mounted so
// Back-to-close follows `open`; its content mounts fresh each time it opens.
function Viewer({ open, ...props }: ViewerProps & { open: { start: number; opener: HTMLElement | null } | null }) {
  useBackCloses(open !== null, props.onClose);
  return (
    <DialogPrimitive.Root open={open !== null} onOpenChange={(next) => (next ? undefined : props.onClose())}>
      <DialogPrimitive.Portal>
        {open ? <ViewerContent {...props} start={open.start} opener={open.opener} /> : null}
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// It opens on the photo that was chosen and steps by swipe, by the previous and next buttons, and by
// the Left and Right keys. Each photo carries its credit, and a listing photo links to the listing.
// From 768px a thumbnail strip sits under the photo.
function ViewerContent({
  searchId,
  homeId,
  slides,
  start,
  site,
  sourceUrl,
  canManage,
  photosHidden = false,
  opener,
  onClose,
  onFail,
}: ViewerProps & {
  start: number;
  // What opened the viewer, which gets focus back when it closes.
  opener: HTMLElement | null;
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const total = slides.length;
  const [first] = useState(() => Math.min(start, Math.max(total - 1, 0)));
  const { ref: strip, index, onScroll, go, step, near } = useSlideStrip(
    slides.map((slide) => slide.id),
    first,
  );
  const content = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const current = slides[index];
  const shownCredit = slideCredit(current, site);

  // Open on the chosen photo: a jump, never a scroll through the ones before it.
  useLayoutEffect(() => {
    const element = strip.current;
    if (element && first > 0) element.scrollTo({ left: first * element.clientWidth, behavior: "instant" });
  }, [strip, first]);

  // The current thumbnail stays in view.
  useEffect(() => {
    const row = thumbs.current;
    const thumb = row?.children[index] as HTMLElement | undefined;
    if (!row || !thumb || row.clientWidth === 0) return;
    if (thumb.offsetLeft < row.scrollLeft || thumb.offsetLeft + thumb.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({
        left: thumb.offsetLeft - (row.clientWidth - thumb.offsetWidth) / 2,
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
    }
  }, [index]);

  // An end's button hides at that end. Keep keyboard focus on the other one.
  function move(delta: number) {
    const target = index + delta;
    step(delta);
    const focused = document.activeElement;
    if (target <= 0 && focused === previous.current) next.current?.focus();
    if (target >= total - 1 && focused === next.current) previous.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // The delete confirm is portalled out of the viewer; its keys are its own.
    if (!content.current?.contains(event.target as Node)) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  }

  async function upload(files: File[]) {
    if (files.length === 0) return;
    setUploading(true);
    setUploadError(null);
    const result = await uploadPhotos(files, { searchId, homeId });
    setUploading(false);
    if (result.added > 0) {
      toast(detailCopy.photosAdded(result.added));
      router.refresh();
    }
    if (result.error) {
      setUploadError(errorMessage(result.error));
      toast.error(errorMessage(result.error));
    }
  }

  return (
    <>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink" />
      <DialogPrimitive.Content
        ref={content}
        aria-describedby={undefined}
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(event) => {
          // Back to what opened it: the tile, the hero photo, or the button.
          if (!opener?.isConnected) return;
          event.preventDefault();
          opener.focus();
        }}
        className="fixed inset-0 z-50 flex flex-col bg-ink text-white"
      >
        <div className="flex h-14 shrink-0 items-center justify-between pt-[env(safe-area-inset-top)] pr-[max(0.25rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]">
          <DialogPrimitive.Title className="text-[15px] font-semibold tabular-nums">
            {total > 0 ? (
              <>
                <span className="sr-only">{`${detailCopy.photosTitle}, ${detailCopy.photoPosition(index + 1, total)}`}</span>
                <span aria-hidden="true" data-slot="viewer-count">
                  {detailCopy.photoCount(index + 1, total)}
                </span>
              </>
            ) : (
              detailCopy.photosTitle
            )}
          </DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label={detailCopy.closePhotos}
            className="flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-white"
          >
            <X aria-hidden="true" className="size-6" />
          </DialogPrimitive.Close>
        </div>
        {total > 0 ? (
          <div className="relative flex min-h-0 flex-1">
            {/* Focusable, so it can be reached and stepped through from the keyboard. */}
            <div
              ref={strip}
              role="region"
              aria-label={detailCopy.photosTitle}
              tabIndex={0}
              onScroll={onScroll}
              className="flex min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline-white focus-visible:-outline-offset-4 [&::-webkit-scrollbar]:hidden"
            >
              {slides.map((slide, position) => (
                <div
                  key={slide.id}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={detailCopy.photoPosition(position + 1, total)}
                  className="flex size-full shrink-0 snap-center items-center justify-center p-2 md:px-16"
                >
                  <SlidePhoto
                    slide={slide}
                    load={near(position)}
                    loading={near(position) ? "eager" : "lazy"}
                    className="max-h-full max-w-full rounded-control object-contain"
                    onFail={onFail}
                  />
                </div>
              ))}
            </div>
            {total > 1 ? (
              <>
                <button
                  ref={previous}
                  type="button"
                  aria-label={homeCopy.previousPhoto}
                  onClick={() => move(-1)}
                  className={cn(viewerArrow, "left-3", index === 0 && "[@media(hover:hover)]:hidden")}
                >
                  <ChevronLeft aria-hidden="true" className="size-6" />
                </button>
                <button
                  ref={next}
                  type="button"
                  aria-label={homeCopy.nextPhoto}
                  onClick={() => move(1)}
                  className={cn(viewerArrow, "right-3", index >= total - 1 && "[@media(hover:hover)]:hidden")}
                >
                  <ChevronRight aria-hidden="true" className="size-6" />
                </button>
              </>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center px-6 text-center text-white/80">
            {photosHidden && site ? homeCopy.photosHidden(site) : detailCopy.noPhotosYet}
          </div>
        )}
        {total > 1 ? (
          <div
            ref={thumbs}
            data-slot="viewer-thumbnails"
            className="relative hidden shrink-0 gap-2 overflow-x-auto px-4 pt-2 [scrollbar-width:none] md:flex [&::-webkit-scrollbar]:hidden"
          >
            {slides.map((slide, position) => (
              <button
                key={slide.id}
                type="button"
                aria-label={detailCopy.showPhoto(position + 1, total)}
                aria-current={position === index || undefined}
                onClick={() => go(position)}
                className={cn(
                  "relative my-1 h-16 w-24 shrink-0 overflow-hidden rounded-[8px] bg-white/10 opacity-55 transition-opacity duration-150 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-white",
                  position === index && "opacity-100",
                )}
              >
                <SlidePhoto slide={slide} load loading="lazy" className="absolute inset-0 size-full object-cover" onFail={onFail} />
                {position === index ? (
                  <span aria-hidden="true" className="absolute inset-0 rounded-[8px] shadow-[inset_0_0_0_2px_white]" />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            {shownCredit ? (
              <p data-slot="viewer-credit" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-white/85">
                <span>{shownCredit}</span>
                {current?.kind === "listing" && site ? (
                  <a
                    href={sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-6 items-center gap-1 font-semibold text-white underline-offset-2 hover:underline focus-visible:outline-white"
                  >
                    {detailCopy.viewOnSite(site)}
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                ) : null}
              </p>
            ) : null}
            {canManage ? <p className="text-[13px] text-white/75">{photoHelper}</p> : null}
            {uploadError ? (
              <p role="alert" className="text-sm font-semibold text-[#FFB4AB]">
                {uploadError}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            {current?.kind === "photo" && current.canDelete ? (
              <ConfirmDialog
                title={detailCopy.deletePhotoTitle}
                body={detailCopy.deletePhotoBody}
                confirmLabel={detailCopy.deletePhoto}
                trigger={
                  <Button variant="ghost" className="text-white hover:bg-white/10 focus-visible:outline-white">
                    {detailCopy.deletePhoto}
                  </Button>
                }
                onConfirm={async () => {
                  const result = await removePhotoAction(searchId, homeId, current.id);
                  if (!result.ok) {
                    toast.error(errorMessage(result.code));
                    throw new Error(result.code);
                  }
                  toast(detailCopy.photoDeleted);
                  if (total <= 1) onClose();
                }}
              />
            ) : null}
            {canManage ? (
              <>
                <Button variant="inverse" pending={uploading} onClick={() => input.current?.click()}>
                  {uploading ? detailCopy.uploading : detailCopy.addPhotos}
                </Button>
                <input
                  ref={input}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  hidden
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    void upload(files);
                  }}
                />
              </>
            ) : null}
          </div>
        </div>
      </DialogPrimitive.Content>
    </>
  );
}

// The desktop mosaic's shape for a gallery of this size (docs/specs/listing-gallery.md § Home page):
// one tile, two equal columns, the cover beside the next two stacked, or the cover beside a 2x2.
function mosaicOf(total: number) {
  if (total <= 1) return { layout: "one", tiles: 1, grid: "grid-cols-1", cover: "" };
  if (total === 2) return { layout: "two", tiles: 2, grid: "grid-cols-2", cover: "" };
  if (total <= 4) return { layout: "three", tiles: 3, grid: "grid-cols-2 grid-rows-2", cover: "row-span-2" };
  return { layout: "five", tiles: 5, grid: "grid-cols-4 grid-rows-2", cover: "col-span-2 row-span-2" };
}

// The phone hero (292px, full bleed, swipeable) and the desktop mosaic (420px, rounded), with the
// full-screen viewer both open (docs/specs/listing-gallery.md § Home page; docs/mockups/Detail.dc.html,
// DesktopDetail.dc.html). A photo that fails to load leaves all three for this page view.
export function HomeGallery(props: GalleryProps) {
  const { searchId, homeId, street, source, site, sourceUrl, slides, canManage, canRemove } = props;
  const { failed, fail } = useFailedPhotos();
  const shown = slides.filter((slide) => !failed.includes(slide.id));
  const total = shown.length;
  const { ref: hero, index: heroIndex, onScroll: onHeroScroll, near: heroNear } = useSlideStrip(shown.map((slide) => slide.id));
  const [viewer, setViewer] = useState<{ start: number; opener: HTMLElement | null } | null>(null);
  const heroCredit = slideCredit(shown[heroIndex], site);
  const mosaic = mosaicOf(total);

  function openViewer(start: number, opener?: HTMLElement) {
    setViewer({ start, opener: opener ?? null });
  }

  // With Add photos over it, the placeholder's words sit above the button row.
  const placeholder = (
    <HomeImage
      source={source}
      street={street}
      canAddPhoto={canManage}
      photosHidden={props.photosHidden}
      showCredit={false}
      className={cn("absolute inset-0", canManage && "[&>div]:pb-[64px] lg:[&>div]:pb-[72px]")}
    />
  );
  const addPhotos = (
    <button type="button" onClick={(event) => openViewer(0, event.currentTarget)} className={photoButton}>
      <ImagePlus aria-hidden="true" className="size-4" />
      {detailCopy.addPhotos}
    </button>
  );

  return (
    <>
      <div className="relative h-[292px] bg-line lg:hidden">
        {total > 0 ? (
          <div
            ref={hero}
            onScroll={onHeroScroll}
            className="flex size-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {shown.map((slide, position) => (
              <button
                key={slide.id}
                type="button"
                aria-label={detailCopy.openPhoto(position + 1, total)}
                onClick={(event) => openViewer(position, event.currentTarget)}
                className="relative size-full shrink-0 snap-start focus-visible:outline-offset-[-4px]"
              >
                <SlidePhoto
                  slide={slide}
                  load={heroNear(position)}
                  loading={position === 0 ? "eager" : "lazy"}
                  className="absolute inset-0 size-full object-cover"
                  onFail={fail}
                />
              </button>
            ))}
          </div>
        ) : (
          placeholder
        )}
        <Link href={`/s/${searchId}`} aria-label={detailCopy.backToHomes} className={cn(roundButton, "absolute top-2.5 left-2")}>
          <span>
            <BackArrow size={20} />
          </span>
        </Link>
        <div className="absolute top-2.5 right-2 flex">
          <ShareButton title={street} />
          <MoreMenu
            searchId={searchId}
            homeId={homeId}
            street={street}
            openLabel={props.openLabel}
            openHref={props.openHref}
            address={props.address}
            onAddPhotos={canManage ? () => openViewer(0) : undefined}
            canRemove={canRemove}
          />
        </div>
        {total > 0 ? (
          <>
            <span data-slot="photo-count" aria-hidden="true" className={cn(pill, "absolute bottom-3 left-3 text-xs font-[550] tabular-nums")}>
              {detailCopy.photoCount(heroIndex + 1, total)}
            </span>
            <span aria-live="polite" className="sr-only">
              {detailCopy.photoPosition(heroIndex + 1, total)}
            </span>
          </>
        ) : canManage ? (
          <div className="absolute right-3 bottom-3">{addPhotos}</div>
        ) : null}
        {heroCredit ? (
          <span data-slot="photo-credit" className={cn(credit, "absolute right-3 bottom-3 text-[11px] font-medium")}>
            {heroCredit}
          </span>
        ) : null}
      </div>

      <div
        data-slot="photo-mosaic"
        data-layout={total > 0 ? mosaic.layout : "none"}
        className={cn(
          "relative mt-3 hidden h-[420px] gap-2 overflow-hidden rounded-[20px] lg:grid",
          total > 0 ? mosaic.grid : "bg-line",
        )}
      >
        {total > 0
          ? shown.slice(0, mosaic.tiles).map((slide, position) => {
              // The cover carries the credit. Another tile repeats one only when it differs, such as
              // a household photo's "Added by Kaja"; the viewer credits every photo.
              const tileCredit = slideCredit(slide, site);
              const showTileCredit = position === 0 || tileCredit !== slideCredit(shown[0], site);
              return (
                <div
                  key={slide.id}
                  data-slot="photo-tile"
                  className={cn("relative min-h-0 overflow-hidden bg-line", position === 0 && mosaic.cover)}
                >
                  <button
                    type="button"
                    aria-label={detailCopy.openPhoto(position + 1, total)}
                    onClick={(event) => openViewer(position, event.currentTarget)}
                    className="group/tile absolute inset-0 focus-visible:outline-none"
                  >
                    <SlidePhoto slide={slide} load className="absolute inset-0 size-full object-cover" onFail={fail} />
                    <span aria-hidden="true" className="absolute inset-0 bg-ink/0 transition-colors duration-200 group-hover/tile:bg-ink/15" />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 hidden shadow-[inset_0_0_0_3px_var(--color-brand),inset_0_0_0_5px_white] group-focus-visible/tile:block"
                    />
                  </button>
                  {tileCredit && showTileCredit ? (
                    <span className={cn(credit, "absolute top-3 right-3 h-[22px] px-2 text-[11px] font-medium")}>{tileCredit}</span>
                  ) : null}
                </div>
              );
            })
          : placeholder}
        <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-end justify-between gap-2">
          <div className="pointer-events-auto">{canManage ? addPhotos : null}</div>
          {total > 0 ? (
            <button type="button" onClick={(event) => openViewer(0, event.currentTarget)} className={cn(photoButton, "pointer-events-auto")}>
              <LayoutGrid aria-hidden="true" className="size-4" strokeWidth={2} />
              {detailCopy.allPhotos(total)}
            </button>
          ) : null}
        </div>
      </div>

      <Viewer
        open={viewer}
        searchId={searchId}
        homeId={homeId}
        slides={shown}
        site={site}
        sourceUrl={sourceUrl}
        canManage={canManage}
        photosHidden={props.photosHidden}
        onClose={() => setViewer(null)}
        onFail={fail}
      />
    </>
  );
}

export function AllHomesLink({ searchId }: { searchId: string }) {
  return (
    <Link
      href={`/s/${searchId}`}
      className="relative hidden h-9 items-center gap-1.5 text-sm font-semibold text-ink/80 after:absolute after:inset-x-0 after:-inset-y-1 hover:text-ink lg:inline-flex"
    >
      <BackArrow size={16} />
      {detailCopy.allHomes}
    </Link>
  );
}
