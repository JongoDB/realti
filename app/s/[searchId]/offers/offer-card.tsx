import Link from "next/link";
import { HomeImage } from "@/components/realti/home-image";
import { OfferActions, type DraftTerms, type OfferActionsKind } from "@/components/realti/offer-actions";
import { OfferChips, OfferProgress, OfferStatusPill } from "@/components/realti/offer-status";
import type { RealtorRef } from "@/lib/copy/rest";
import type { Source } from "@/lib/listings/parse-url";
import type { OfferPill, OfferStep } from "@/lib/offers/status-view";

export type OfferCardView = {
  id: string;
  homeId: string;
  homeHref: string;
  street: string;
  listedAt: string;
  cover: string | null;
  imageUrl: string | null;
  source: Source;
  pill: OfferPill;
  price: string;
  // "your price" for the household, "requested price" for the realtor.
  priceLabel: string;
  chips: string[];
  note: string | null;
  draftNote: string | null;
  // Saved, Sent to <realtor>, <realtor> confirms (lib/offers/status-view.ts).
  steps: OfferStep[] | null;
  // Withdrawn: the line stays, in gray.
  ended: boolean;
  message: { label: string; href: string } | null;
  actions: OfferActionsKind;
  confirmNote: string | null;
  draft: DraftTerms | null;
};

export function OfferCard({
  searchId,
  card,
  waitingOn,
  hasRealtor,
}: {
  searchId: string;
  card: OfferCardView;
  waitingOn: RealtorRef;
  hasRealtor: boolean;
}) {
  return (
    <article className="rounded-card border border-line bg-surface px-4 pt-3.5 pb-4">
      <div className="flex items-center gap-3">
        <HomeImage
          cover={card.cover}
          imageUrl={card.imageUrl}
          source={card.source}
          street={card.street}
          showCredit={false}
          className="size-14 shrink-0 rounded-control"
        />
        <div className="min-w-0 flex-1">
          <Link
            href={card.homeHref}
            className="block truncate text-[15px] leading-[1.25] font-[650] text-ink transition-colors duration-150 hover:text-brand-strong"
          >
            {card.street}
          </Link>
          <p className="truncate text-[13px] leading-[1.3] text-muted">{card.listedAt}</p>
        </div>
        <OfferStatusPill pill={card.pill} className="max-w-[50%]" />
      </div>

      <p className="mt-3.5 flex items-baseline gap-2">
        <span className="font-display text-[28px] leading-[1.2] font-bold tracking-[-0.025em] text-ink tabular-nums">
          {card.price}
        </span>
        <span className="text-[13px] text-muted">{card.priceLabel}</span>
      </p>

      <OfferChips chips={card.chips} className="mt-2" />

      {card.note ? <p className="mt-2.5 text-sm leading-[1.45] break-words text-[#3a434e]">{card.note}</p> : null}
      {card.draftNote ? <p className="mt-2.5 text-[13px] leading-[1.3] text-muted">{card.draftNote}</p> : null}

      {card.steps ? <OfferProgress steps={card.steps} ended={card.ended} className="mt-3.5" /> : null}

      {card.confirmNote ? <p className="mt-3 text-[13px] leading-[1.3] text-muted">{card.confirmNote}</p> : null}

      <OfferActions
        searchId={searchId}
        homeId={card.homeId}
        street={card.street}
        kind={card.actions}
        message={card.message}
        waitingOn={waitingOn}
        hasRealtor={hasRealtor}
        draft={card.draft}
      />
    </article>
  );
}
