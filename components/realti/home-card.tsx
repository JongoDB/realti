"use client";

import { Check, SquareCheck, Copy, ExternalLink, House, MessageCircle, Pencil, Trash2, X } from "lucide-react";
import Link from "next/link";
import { Fragment, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { deleteHomeAction } from "@/app/s/[searchId]/homes/actions";
import { CardPhotos } from "@/components/realti/card-photos";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { FitMeter } from "@/components/realti/fit-meter";
import { PriceText } from "@/components/realti/price-text";
import { StatLine } from "@/components/realti/stat-line";
import { TileMenu, TileMenuTrigger } from "@/components/realti/tile-menu";
import { rememberListOpen } from "@/lib/homes/back-to-list";
import { StatusPill } from "@/components/realti/status-pill";
import { VoteButtons } from "@/components/realti/vote-buttons";
import { VoteStack } from "@/components/realti/vote-stack";
import { VoteSummary } from "@/components/realti/vote-summary";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { formatPostalAddress } from "@/lib/address";
import { homeCopy, listingSiteName } from "@/lib/copy";
import { selectHomesCopy } from "@/lib/copy/select-homes";
import { tileCopy } from "@/lib/copy/tile-menus";
import { listCopy } from "@/lib/copy/list";
import type { VoteValue } from "@/lib/homes/collaborate";
import type { HomeListItem } from "@/lib/homes/commands";
import { cardGallery } from "@/lib/homes/gallery";
import { homeTileActions } from "@/lib/tile-actions";
import { planCopy } from "@/lib/copy/plan";
import type { StoredSearchRole } from "@/lib/roles";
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

// All entry points share the role-filtered items and today's Remove home confirmation.
function HomeTileMenu({ home, searchId, role, selecting, onSelect, children }: { home: CardHome; searchId: string; role: StoredSearchRole; selecting: boolean; onSelect?: () => void; children: ReactElement }) {
  const [confirming, setConfirming] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const selectionTarget = useRef<HTMLElement | null>(null);
  const street = streetOf(home);
  const postal = formatPostalAddress(home);
  const site = listingSiteName(home.source) ?? home.displayHost;
  const href = `/s/${searchId}/homes/${home.id}`;
  const actions = homeTileActions(role, { hasAddress: Boolean(postal), canRemove: home.canRemove, selecting });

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
      <TileMenu
        label={copy.more(street)}
        moreRef={more}
        restoreFocus={!confirming && !selecting}
        disabled={selecting}
        onCloseAutoFocus={() => {
          const article = selectionTarget.current;
          selectionTarget.current = null;
          // Transfer after the menu's modal focus scope has been removed.
          if (article) requestAnimationFrame(() => article.querySelector<HTMLInputElement>('input[type="checkbox"]')?.focus());
        }}
        triggerClassName="absolute top-[3px] right-[3px]"
        items={actions.map((action) => {
          switch (action) {
            case "open": return (
              <DropdownMenuItem key={action} asChild className="h-11">
                <Link href={href}><House aria-hidden="true" />{copy.openHome}</Link>
              </DropdownMenuItem>
            );
            case "open-new-tab": return (
              <DropdownMenuItem key={action} asChild className="h-11">
                <a href={href} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{tileCopy.openNewTab}</a>
              </DropdownMenuItem>
            );
            case "plan": return (
              <DropdownMenuItem key={action} asChild className="h-11">
                <Link href={`/s/${searchId}/plan?homeId=${home.id}`}><House aria-hidden="true" />{planCopy.viewHome}</Link>
              </DropdownMenuItem>
            );
            case "listing": return (
              <DropdownMenuItem key={action} asChild className="h-11">
                <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{copy.openOn(site)}</a>
              </DropdownMenuItem>
            );
            case "copy-address": return (
              <DropdownMenuItem key={action} className="h-11" onSelect={() => void copyAddress()}><Copy aria-hidden="true" />{copy.copyAddress}</DropdownMenuItem>
            );
            case "edit": return (
              <DropdownMenuItem key={action} asChild className="h-11">
                <Link href={`${href}/edit`}><Pencil aria-hidden="true" />{tileCopy.editFacts}</Link>
              </DropdownMenuItem>
            );
            case "select": return (
              <DropdownMenuItem key={action} className="h-11" onSelect={() => {
                selectionTarget.current = more.current?.closest("article") ?? null;
                onSelect?.();
              }}><SquareCheck aria-hidden="true" />{selectHomesCopy.select}</DropdownMenuItem>
            );
            case "remove": return (
              <Fragment key={action}>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="h-11 text-no-text data-[highlighted]:bg-no-tint" onSelect={() => setConfirming(true)}><Trash2 aria-hidden="true" />{copy.remove}</DropdownMenuItem>
              </Fragment>
            );
          }
        })}
      >
        {children}
      </TileMenu>
      {actions.includes("remove") ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={(next) => {
            setConfirming(next);
            if (!next) window.setTimeout(() => more.current?.focus(), 0);
          }}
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
  role,
  onVote,
  priority = false,
  resetKey,
  onSelect,
  selection,
}: {
  home: CardHome;
  searchId: string;
  role: StoredSearchRole;
  onVote: (home: CardHome, vote: VoteValue | null) => void;
  // The first two cards on the list load their cover at once.
  priority?: boolean;
  // The list's sort and filters (docs/specs/listing-gallery.md § Homes list cards, State).
  resetKey?: string;
  onSelect?: () => void;
  selection?: { checked: boolean; focus: boolean; focused: () => void; toggle: () => void };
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
    <HomeTileMenu home={home} searchId={searchId} role={role} selecting={Boolean(selection)} onSelect={onSelect}>
      <article
        aria-label={street}
        data-selecting={selection ? "true" : undefined}
        className={cn(selection?.checked && "ring-2 ring-brand", "group/card relative flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface has-[[data-slot=card-link]:focus-visible]:outline-2 has-[[data-slot=card-link]:focus-visible]:outline-offset-2 has-[[data-slot=card-link]:focus-visible]:outline-brand")}
      >
        {selection ? (
          <>
            <input
              type="checkbox"
              aria-label={selectHomesCopy.checkbox(street)}
              checked={selection.checked}
              onChange={selection.toggle}
              autoFocus={selection.focus}
              onFocus={() => { if (selection.focus) selection.focused(); }}
              className="peer absolute inset-0 z-20 m-0 size-full cursor-pointer opacity-0"
            />
            <span aria-hidden="true" className={cn(
              "pointer-events-none absolute top-[3px] right-[3px] z-20 flex size-11 items-center justify-center rounded-control border-2 shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand",
              selection.checked ? "border-brand bg-brand text-white" : "border-line-strong bg-surface text-ink",
            )}>{selection.checked ? <Check className="size-6" /> : null}</span>
          </>
        ) : null}
        <div inert={Boolean(selection)} aria-hidden={selection ? true : undefined} className="contents">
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
        <TileMenuTrigger />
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
              onClick={(event) => {
                if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberListOpen(searchId, home.id);
              }}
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
        </div>
      </article>
    </HomeTileMenu>
  );
}
