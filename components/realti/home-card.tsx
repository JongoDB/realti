"use client";

import { Copy, ExternalLink, House, MessageCircle, MoreHorizontal, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type MouseEvent } from "react";
import { deleteHomeAction } from "@/app/s/[searchId]/homes/actions";
import { CardPhotos } from "@/components/realti/card-photos";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { FitMeter } from "@/components/realti/fit-meter";
import { PriceText } from "@/components/realti/price-text";
import { StatLine } from "@/components/realti/stat-line";
import { StatusPill } from "@/components/realti/status-pill";
import { VoteButtons } from "@/components/realti/vote-buttons";
import { VoteStack } from "@/components/realti/vote-stack";
import { VoteSummary } from "@/components/realti/vote-summary";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { formatPostalAddress } from "@/lib/address";
import { homeCopy, listingSiteName } from "@/lib/copy";
import { listCopy } from "@/lib/copy/list";
import type { VoteValue } from "@/lib/homes/collaborate";
import type { HomeListItem } from "@/lib/homes/commands";
import { cardGallery } from "@/lib/homes/gallery";
import { cn } from "@/lib/utils";

const copy = listCopy.card;

// A home removed from a card. The remove action redirects back to the list, so the list says
// "Removed <street>" once the home is gone from it (app/s/[searchId]/homes-list.tsx).
export const pendingRemoval: { current: { id: string; street: string } | null } = { current: null };

export type CardHome = Pick<
  HomeListItem,
  | "id"
  | "addressLine"
  | "city"
  | "state"
  | "zip"
  | "priceCents"
  | "beds"
  | "baths"
  | "sqft"
  | "lotSqft"
  | "status"
  | "source"
  | "canonicalUrl"
  | "displayHost"
  | "imageUrl"
  | "listingPhotoUrls"
  | "listingPhotoCount"
  | "uploadedPhotos"
  | "uploadedPhotoCount"
  | "fit"
  | "missLabel"
  | "myVote"
  | "voters"
  | "commentCount"
  | "canRemove"
>;

function streetOf(home: CardHome) {
  return home.addressLine?.trim() || home.displayHost;
}

// The ⋯ menu (docs/mockups/Main.dc.html). On a desktop pointer it shows on hover or focus, as
// the desktop artboard draws no button; on touch it always shows.
function MoreMenu({ home, searchId }: { home: CardHome; searchId: string }) {
  const [confirming, setConfirming] = useState(false);
  const street = streetOf(home);
  const postal = formatPostalAddress(home);
  const site = listingSiteName(home.source) ?? home.displayHost;

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(postal);
      toast(copy.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={copy.more(street)}
            className="absolute top-[3px] right-[3px] z-10 flex size-11 items-center justify-center rounded-full transition-opacity duration-150 focus-visible:outline-offset-[-2px] data-[state=open]:opacity-100 lg:pointer-fine:opacity-0 lg:pointer-fine:group-hover/card:opacity-100 lg:pointer-fine:group-focus-within/card:opacity-100"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-surface/95 text-ink">
              <MoreHorizontal aria-hidden="true" className="size-[18px]" />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8} className="w-60">
          <DropdownMenuItem asChild className="h-11">
            <Link href={`/s/${searchId}/homes/${home.id}`}>
              <House aria-hidden="true" />
              {copy.openHome}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="h-11">
            <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              {copy.openOn(site)}
            </a>
          </DropdownMenuItem>
          {postal ? (
            <DropdownMenuItem className="h-11" onSelect={() => void copyAddress()}>
              <Copy aria-hidden="true" />
              {copy.copyAddress}
            </DropdownMenuItem>
          ) : null}
          {home.canRemove ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="h-11 text-no-text" onSelect={() => setConfirming(true)}>
                <Trash2 aria-hidden="true" />
                {copy.remove}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {home.canRemove ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={homeCopy.removeTitle(street)}
          body={homeCopy.removeBody}
          confirmLabel={homeCopy.removeConfirm}
          formAction={async (formData) => {
            pendingRemoval.current = { id: home.id, street };
            await deleteHomeAction(formData);
          }}
          fields={{ searchId, homeId: home.id }}
        />
      ) : null}
    </>
  );
}

// A home on the list (docs/mockups/Main.dc.html and DesktopHomes.dc.html). The whole card is one
// link: the address link stretches over it, and the menu, the vote buttons, and the avatars sit
// above it so they never navigate. The photos sit above it too, so they can swipe, and a tap on
// one follows the link. Below lg it is the phone card, from lg the desktop one.
export function HomeCard({
  home,
  searchId,
  onVote,
  priority = false,
  resetKey,
}: {
  home: CardHome;
  searchId: string;
  onVote: (home: CardHome, vote: VoteValue | null) => void;
  // The first two cards on the list load their cover at once.
  priority?: boolean;
  // The list's sort and filters (docs/specs/listing-gallery.md § Homes list cards, State).
  resetKey?: string;
}) {
  const street = streetOf(home);
  const address = formatPostalAddress(home) || home.displayHost;
  const unvoted = home.myVote == null;
  const link = useRef<HTMLAnchorElement>(null);
  const href = `/s/${searchId}/homes/${home.id}`;
  const gallery = cardGallery(home);

  // A tap on a photo does what a click on the card's link does, new tab included.
  function openHome(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      window.open(href, "_blank", "noopener");
      return;
    }
    link.current?.click();
  }
  return (
    <article
      aria-label={street}
      className="group/card relative flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface has-[[data-slot=card-link]:focus-visible]:outline-2 has-[[data-slot=card-link]:focus-visible]:outline-offset-2 has-[[data-slot=card-link]:focus-visible]:outline-brand"
    >
      <CardPhotos
        slides={gallery.slides}
        total={gallery.total}
        street={street}
        source={home.source}
        href={href}
        onOpen={openHome}
        priority={priority}
        resetKey={resetKey}
        className="aspect-[356/206] lg:aspect-[16/10]"
      >
        <StatusPill status={home.status} className="absolute top-3 left-3" />
      </CardPhotos>
      <MoreMenu home={home} searchId={searchId} />
      <div className="px-4 pt-3.5 pb-4">
        <div className="flex items-start justify-between gap-3">
          <PriceText cents={home.priceCents} size="card" />
          <FitMeter fit={home.fit} />
        </div>
        <StatLine beds={home.beds} baths={home.baths} sqft={home.sqft} lotSqft={home.lotSqft} className="mt-1.5" />
        <p className="mt-1 truncate text-sm text-muted">
          <Link
            ref={link}
            href={href}
            data-slot="card-link"
            className="text-muted no-underline after:absolute after:inset-0 after:content-[''] hover:text-muted focus-visible:outline-none"
          >
            {address}
          </Link>
        </p>
        {home.missLabel ? (
          <>
            <p className="mt-2 flex items-center gap-1.5 text-[13px] font-[550] text-no-text lg:hidden">
              <X aria-hidden="true" strokeWidth={2.4} className="size-3.5 shrink-0" />
              {home.missLabel}
            </p>
            <p className="mt-2 hidden text-[13px] font-[550] text-no-text lg:block">{homeCopy.ruledOut(home.missLabel)}</p>
          </>
        ) : null}
        <div aria-hidden="true" className="my-3 h-px bg-chip" />
        {unvoted ? (
          <div className="lg:hidden">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[13px] font-[650] text-brand">
                <span aria-hidden="true" className="size-[7px] rounded-full bg-brand" />
                {copy.yourTurnToVote}
              </span>
              <VoteSummary voters={home.voters} className="text-muted" />
            </div>
            <VoteButtons
              value={home.myVote}
              onVote={(vote) => {
                // The buttons give way to the tally, so keep focus on the card instead of losing it.
                link.current?.focus({ preventScroll: true });
                onVote(home, vote);
              }}
              variant="card"
              label={copy.voteOn(street)}
              className="relative z-10"
            />
          </div>
        ) : null}
        <div className={cn("flex items-center justify-between gap-2", unvoted && "hidden lg:flex")}>
          <div className="flex min-w-0 items-center gap-3">
            <VoteStack voters={home.voters} className="relative z-10" />
            <VoteSummary voters={home.voters} className="whitespace-nowrap" />
          </div>
          <span className="flex h-9 shrink-0 items-center gap-[5px] text-[13px] text-muted lg:hidden">
            <MessageCircle aria-hidden="true" className="size-4" />
            {home.commentCount}
            <span className="sr-only">{copy.comments(home.commentCount)}</span>
          </span>
          {unvoted ? (
            <span className="hidden h-7 shrink-0 items-center rounded-full bg-brand-tint px-2.5 text-xs font-[650] whitespace-nowrap text-brand lg:flex">
              {copy.yourTurn}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}
