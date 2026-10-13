import Link from "next/link";
import { HomeImage } from "@/components/realti/home-image";
import { offersCopy, type RealtorRef } from "@/lib/copy/rest";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { OfferActions, type DraftTerms, type OfferActionsKind } from "./offer-actions";

type PillTone = "draft" | "waiting" | "confirmed" | "withdrawn";

export type OfferCardView = {
  id: string;
  homeId: string;
  homeHref: string;
  street: string;
  listedAt: string;
  cover: string | null;
  imageUrl: string | null;
  source: Source;
  pill: { tone: PillTone; label: string };
  price: string;
  chips: string[];
  note: string | null;
  draftNote: string | null;
  // Saved, Sent to <realtor>, <realtor> confirms. A null date has not happened yet.
  steps: { label: string; date: string | null }[] | null;
  // Withdrawn: the line stays, in gray.
  ended: boolean;
  message: { label: string; href: string } | null;
  actions: OfferActionsKind;
  confirmNote: string | null;
  draft: DraftTerms | null;
};

// docs/mockups/Offers.dc.html: Waiting is the brand tint and Draft the chip gray. Confirmed is
// solid brand and Withdrawn is gray: green, amber, and red mean votes and fit only. The words
// carry the state; the fill only repeats it.
const pillTones: Record<PillTone, string> = {
  draft: "bg-chip text-[#47505b]",
  waiting: "bg-brand-tint text-brand",
  confirmed: "bg-brand text-white",
  withdrawn: "bg-chip text-muted",
};

export function OfferCard({ searchId, card, waitingOn }: { searchId: string; card: OfferCardView; waitingOn: RealtorRef }) {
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
        <span
          className={cn(
            "inline-flex h-[26px] max-w-[50%] shrink-0 items-center rounded-full px-2.5 text-xs font-[650] whitespace-nowrap",
            pillTones[card.pill.tone],
          )}
        >
          <span className="truncate">{card.pill.label}</span>
        </span>
      </div>

      <p className="mt-3.5 flex items-baseline gap-2">
        <span className="font-display text-[28px] leading-[1.2] font-bold tracking-[-0.025em] text-ink tabular-nums">
          {card.price}
        </span>
        <span className="text-[13px] text-muted">{offersCopy.yourPrice}</span>
      </p>

      <ul className="mt-2 flex flex-wrap gap-1.5">
        {card.chips.length > 0 ? (
          card.chips.map((chip, index) => (
            <li
              // Other contingency is free text and can repeat a named one.
              key={`${index}-${chip}`}
              className="inline-flex min-h-[26px] max-w-full items-center rounded-[8px] bg-chip px-2.5 py-0.5 text-[13px] leading-tight font-[550] break-words text-ink"
            >
              {chip}
            </li>
          ))
        ) : (
          <li className="inline-flex h-[26px] items-center rounded-[8px] bg-chip px-2.5 text-[13px] font-[550] text-muted">
            {offersCopy.noContingencies}
          </li>
        )}
      </ul>

      {card.note ? <p className="mt-2.5 text-sm leading-[1.45] break-words text-[#3a434e]">{card.note}</p> : null}
      {card.draftNote ? <p className="mt-2.5 text-[13px] leading-[1.3] text-muted">{card.draftNote}</p> : null}

      {card.steps ? (
        <ol aria-label={offersCopy.progress} className="mt-3.5 grid grid-cols-3 gap-1.5">
          {card.steps.map((step) => {
            const done = step.date != null;
            return (
              <li key={step.label} className="min-w-0">
                <div
                  aria-hidden="true"
                  className={cn("h-1 rounded-full", done ? (card.ended ? "bg-muted" : "bg-brand") : "bg-line-strong")}
                />
                <p className={cn("mt-1.5 text-xs leading-4 font-semibold", done ? "text-ink" : "text-muted")}>
                  {step.label}
                </p>
                <p className="text-xs leading-4 text-muted">{step.date ?? offersCopy.notYet}</p>
              </li>
            );
          })}
        </ol>
      ) : null}

      {card.confirmNote ? <p className="mt-3 text-[13px] leading-[1.3] text-muted">{card.confirmNote}</p> : null}

      <OfferActions
        searchId={searchId}
        homeId={card.homeId}
        street={card.street}
        kind={card.actions}
        message={card.message}
        waitingOn={waitingOn}
        draft={card.draft}
      />
    </article>
  );
}
