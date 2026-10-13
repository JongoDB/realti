"use client";

import { ImagePlus, LayoutGrid, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useEffectEvent, useRef, useState, type UIEvent } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { HomeImage } from "@/components/realti/home-image";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { homeCopy, photoHelper } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage } from "@/lib/errors";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { removePhotoAction } from "./actions";
import { MoreMenu, ShareButton, roundButton } from "./home-actions";
import { uploadPhotos } from "./photo-upload";

// Uploaded photos first, in position order, then the listing site's image (spec § Home detail).
export type Slide = { id: string; kind: "photo" | "listing"; url: string; canDelete: boolean };

type GalleryProps = {
  searchId: string;
  homeId: string;
  street: string;
  source: Source;
  // "Zillow", for "Image via Zillow"; null for a plain link.
  site: string | null;
  slides: Slide[];
  // Buyer and partner: Add photos.
  canManage: boolean;
  canRemove: boolean;
  openLabel: string;
  openHref: string;
  address: string | null;
};

const pill = "flex h-6 items-center rounded-full bg-ink/74 px-[9px] text-white";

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

function SlideImage({ slide, eager, onFail }: { slide: Slide; eager?: boolean; onFail: (id: string) => void }) {
  return (
    // A plain <img>: the listing image is hotlinked, never re-hosted (spec § Listing image), and
    // uploaded photos are member-gated bytes that next/image would send through its optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={slide.url}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      className="absolute inset-0 size-full object-cover"
      onError={() => onFail(slide.id)}
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) onFail(slide.id);
      }}
    />
  );
}

function Viewer({
  searchId,
  homeId,
  slides,
  start,
  canManage,
  onClose,
}: {
  searchId: string;
  homeId: string;
  slides: Slide[];
  start: number | null;
  canManage: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const open = start !== null;
  const [index, setIndex] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useBackCloses(open, onClose);
  const current = slides[Math.min(index, slides.length - 1)];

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
    <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            // Start on the photo that was tapped.
            requestAnimationFrame(() => {
              const element = strip.current;
              if (element && start) element.scrollTo({ left: start * element.clientWidth, behavior: "instant" });
              setIndex(start ?? 0);
            });
          }}
          className="fixed inset-0 z-50 flex flex-col bg-ink text-white"
        >
          <div className="flex h-14 shrink-0 items-center justify-between pt-[env(safe-area-inset-top)] pr-[max(0.25rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]">
            <DialogPrimitive.Title className="text-[15px] font-semibold tabular-nums">
              {slides.length > 0
                ? `${detailCopy.photosTitle}, ${detailCopy.photoCount(Math.min(index, slides.length - 1) + 1, slides.length)}`
                : detailCopy.photosTitle}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label={detailCopy.closePhotos}
              className="flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-white"
            >
              <X aria-hidden="true" className="size-6" />
            </DialogPrimitive.Close>
          </div>
          {slides.length > 0 ? (
            // Focusable, so the arrow keys scroll it (it holds nothing else to focus).
            <div
              ref={strip}
              role="region"
              aria-label={detailCopy.photosTitle}
              tabIndex={0}
              onScroll={(event: UIEvent<HTMLDivElement>) => {
                const element = event.currentTarget;
                setIndex(Math.round(element.scrollLeft / Math.max(element.clientWidth, 1)));
              }}
              className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline-white focus-visible:-outline-offset-4 [&::-webkit-scrollbar]:hidden"
            >
              {slides.map((slide, position) => (
                <div
                  key={slide.id}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={detailCopy.photoCount(position + 1, slides.length)}
                  className="flex size-full shrink-0 snap-center items-center justify-center p-2"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- see SlideImage */}
                  <img
                    src={slide.url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="max-h-full max-w-full rounded-control object-contain"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-white/80">{detailCopy.noPhotosYet}</div>
          )}
          <div className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:flex-row md:items-center md:justify-between">
            <div className="flex flex-col gap-1">
              {canManage ? <p className="text-[13px] text-white/80">{photoHelper}</p> : null}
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
                    if (slides.length <= 1) onClose();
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
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// The phone hero (292px, full bleed, swipeable) and the desktop banner (420px, rounded), with the
// full-screen viewer both open (docs/mockups/Detail.dc.html, DesktopDetail.dc.html).
export function HomeGallery(props: GalleryProps) {
  const { searchId, homeId, street, source, site, slides, canManage, canRemove } = props;
  const [index, setIndex] = useState(0);
  const [viewer, setViewer] = useState<number | null>(null);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const fail = (id: string) => setFailed((list) => (list.includes(id) ? list : [...list, id]));
  const total = slides.length;
  const current = slides[Math.min(index, total - 1)];
  const credited = (slide: Slide | undefined) => slide?.kind === "listing" && site != null && !failed.includes(slide.id);
  // With Add photos over it, the placeholder's words sit above the button row.
  const placeholder = (
    <HomeImage
      source={source}
      street={street}
      canAddPhoto={canManage}
      showCredit={false}
      className={cn("absolute inset-0", canManage && "[&>div]:pb-[64px] lg:[&>div]:pb-[72px]")}
    />
  );
  const addPhotos = (
    <button
      type="button"
      onClick={() => setViewer(0)}
      className="flex h-10 items-center gap-2 rounded-[10px] bg-surface/95 px-3.5 text-sm font-semibold text-ink"
    >
      <ImagePlus aria-hidden="true" className="size-4" />
      {detailCopy.addPhotos}
    </button>
  );

  return (
    <>
      <div className="relative h-[292px] bg-line lg:hidden">
        {total > 0 ? (
          <div
            onScroll={(event: UIEvent<HTMLDivElement>) => {
              const element = event.currentTarget;
              setIndex(Math.round(element.scrollLeft / Math.max(element.clientWidth, 1)));
            }}
            className="flex size-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {slides.map((slide, position) => (
              <button
                key={slide.id}
                type="button"
                aria-label={detailCopy.openPhoto(position + 1, total)}
                onClick={() => setViewer(position)}
                className="relative size-full shrink-0 snap-start focus-visible:outline-offset-[-4px]"
              >
                {failed.includes(slide.id) ? placeholder : <SlideImage slide={slide} eager={position === 0} onFail={fail} />}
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
            onAddPhotos={canManage ? () => setViewer(0) : undefined}
            canRemove={canRemove}
          />
        </div>
        {total > 0 ? (
          <span
            data-slot="photo-count"
            aria-live="polite"
            className={cn(pill, "absolute bottom-3 left-3 text-xs font-[550] tabular-nums")}
          >
            {detailCopy.photoCount(Math.min(index, total - 1) + 1, total)}
          </span>
        ) : canManage ? (
          <div className="absolute right-3 bottom-3">{addPhotos}</div>
        ) : null}
        {credited(current) && site ? (
          <span className={cn(pill, "absolute right-3 bottom-3 rounded-[6px] text-[11px] font-medium")}>
            {homeCopy.imageCredit(site)}
          </span>
        ) : null}
      </div>

      <div className="relative mt-3 hidden h-[420px] overflow-hidden rounded-[20px] bg-line lg:block">
        {total > 0 && slides[0] ? (
          <button
            type="button"
            aria-label={detailCopy.openPhoto(1, total)}
            onClick={() => setViewer(0)}
            className="absolute inset-0 focus-visible:outline-offset-[-4px]"
          >
            {failed.includes(slides[0].id) ? placeholder : <SlideImage slide={slides[0]} onFail={fail} />}
          </button>
        ) : (
          placeholder
        )}
        <div className="absolute bottom-4 left-4 flex gap-2">
          {total > 0 ? (
            <button
              type="button"
              onClick={() => setViewer(0)}
              className="flex h-10 items-center gap-2 rounded-[10px] bg-surface/95 px-3.5 text-sm font-semibold text-ink"
            >
              <LayoutGrid aria-hidden="true" className="size-4" strokeWidth={2} />
              {detailCopy.allPhotos(total)}
            </button>
          ) : null}
          {canManage ? addPhotos : null}
        </div>
        {credited(slides[0]) && site ? (
          <span className={cn(pill, "absolute right-4 bottom-4 rounded-[6px] text-xs font-medium")}>
            {homeCopy.imageCredit(site)}
          </span>
        ) : null}
      </div>

      <Viewer
        searchId={searchId}
        homeId={homeId}
        slides={slides}
        start={viewer}
        canManage={canManage}
        onClose={() => setViewer(null)}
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
