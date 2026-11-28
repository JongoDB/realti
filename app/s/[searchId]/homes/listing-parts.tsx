"use client";

import { Check, CircleAlert, Info, Link as LinkIcon, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { HomeImage } from "@/components/realti/home-image";
import { PriceText } from "@/components/realti/price-text";
import { StatLine } from "@/components/realti/stat-line";
import { Skeleton } from "@/components/ui/skeleton";
import { addCopy } from "@/lib/copy/add";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { addressText, centsOf, numberOf, type FactValues } from "./fact-values";

// The pieces Add home and Edit facts share (docs/mockups/AddHome.dc.html).

// The close control and title: 56px, ✕ top-left, the title in Bricolage 22px.
export function SubPageHeader({ title, closeHref }: { title: string; closeHref: string }) {
  return (
    <header className="flex h-14 items-center gap-1 pt-1.5 pr-4 pl-1.5">
      <Link
        href={closeHref}
        aria-label={addCopy.close}
        className="flex size-11 items-center justify-center rounded-control text-ink transition-colors duration-150 hover:bg-chip"
      >
        <X aria-hidden="true" strokeWidth={2.2} className="size-[22px]" />
      </Link>
      <h1 className="m-0 font-display text-[22px] leading-[26px] font-bold tracking-[-0.025em]">{title}</h1>
    </header>
  );
}

// The bottom bar that stands in for the tab bar here: it sticks to the bottom of the screen and
// sits at the bottom of a short page.
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-30 mt-auto border-t border-line bg-white/97 px-4 backdrop-blur-md pt-3 pb-[max(30px,calc(env(safe-area-inset-bottom)+12px))]">
      <div className="mx-auto w-full max-w-[560px]">{children}</div>
    </div>
  );
}

// The page column: the phone's 390px design, widened a little on larger screens.
export const pageColumn = "mx-auto w-full max-w-[560px]";

export function LinkGlyph({ className }: { className?: string }) {
  return <LinkIcon aria-hidden="true" strokeWidth={2} className={cn("size-[18px] shrink-0 text-muted", className)} />;
}

// What the read found: thumbnail left, then price, stat line, and address. It follows the facts
// as they are edited.
export function ListingPreview({
  values,
  imageUrl,
  cover,
  source,
  priceHidden = false,
}: {
  values: FactValues;
  imageUrl: string | null;
  cover?: string | null;
  source: Source;
  // The listing's price is withheld (its site's display is off): "Not on file · Ask your agent".
  priceHidden?: boolean;
}) {
  const address = addressText(values);
  const cents = centsOf(values.price);
  return (
    <article className="flex overflow-hidden rounded-card border border-line bg-surface">
      <HomeImage
        cover={cover}
        imageUrl={imageUrl}
        source={source}
        street={values.addressLine.trim()}
        showCredit={false}
        className="size-[116px] flex-none"
      />
      <div className="min-w-0 px-3.5 py-3">
        <PriceText
          cents={cents}
          hidden={priceHidden}
          size="card"
          className={cn("block", cents == null ? "text-[15px] leading-[19px]" : "text-[22px] leading-[26px] tracking-[-0.02em]")}
        />
        <StatLine
          beds={numberOf(values.beds)}
          baths={numberOf(values.baths)}
          sqft={numberOf(values.sqft)}
          lotSqft={null}
          className="mt-1 gap-x-2.5 text-[13px] leading-[17px] text-[#47505B]"
        />
        {address ? <p className="mt-1 text-[13px] leading-[1.35] text-muted">{address}</p> : null}
      </div>
    </article>
  );
}

// The preview card's shape while the read runs, saying which site it is reading.
export function ReadingCard({ site }: { site: string }) {
  return (
    <div role="status" className="flex overflow-hidden rounded-card border border-line bg-surface">
      <Skeleton className="size-[116px] flex-none rounded-none" />
      <div className="flex min-w-0 flex-1 flex-col px-3.5 py-3">
        <Skeleton className="h-[26px] w-28" />
        <Skeleton className="mt-1 h-[17px] w-40 max-w-full" />
        <p className="mt-auto text-[13px] leading-[17px] text-muted">{addCopy.reading(site)}</p>
      </div>
    </div>
  );
}

// The line under the link field. "read" is the mockup's green check line; "notice" is a refused
// read's sentence as an inline alert; "link" is a link Realti keeps without reading; "error" is a
// problem with the link; "helper" is the field's helper before anything happens.
export type LinkLine =
  | { kind: "helper"; text: string }
  | { kind: "read"; text: string }
  | { kind: "notice"; text: string }
  | { kind: "link"; text: string }
  | { kind: "error"; text: string }
  | null;

export function LinkStatus({ line, id }: { line: LinkLine; id: string }) {
  // One polite live region that stays mounted, so each new line is announced.
  return (
    <div role="status" id={id}>
      {line?.kind === "helper" ? <p className="mt-2 text-[13px] leading-[17px] text-muted">{line.text}</p> : null}
      {line?.kind === "read" ? (
        <p className="mt-2 flex items-center gap-1.5 text-[13px] leading-[17px] font-[550] text-yes-text">
          <Check aria-hidden="true" strokeWidth={2.6} className="size-[15px] shrink-0" />
          {line.text}
        </p>
      ) : null}
      {line?.kind === "link" ? (
        <p className="mt-2 flex items-center gap-1.5 text-[13px] leading-[17px] font-[550] text-ink">
          <Info aria-hidden="true" strokeWidth={2.2} className="size-[15px] shrink-0 text-muted" />
          {line.text}
        </p>
      ) : null}
      {line?.kind === "notice" ? (
        <p className="mt-2 flex items-start gap-2 rounded-control bg-maybe-tint px-3 py-2.5 text-[13px] leading-snug font-[550] text-maybe-text">
          <CircleAlert aria-hidden="true" strokeWidth={2.2} className="mt-px size-[15px] shrink-0" />
          {line.text}
        </p>
      ) : null}
      {line?.kind === "error" ? (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-snug font-[550] text-no-text">
          <CircleAlert aria-hidden="true" strokeWidth={2.2} className="mt-px size-[15px] shrink-0" />
          {line.text}
        </p>
      ) : null}
    </div>
  );
}

// A save that failed for a reason with no field of its own, shown above the bar's button.
export function BarAlert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="mb-3 flex items-start gap-2 rounded-control bg-no-tint px-3 py-2.5 text-[13px] leading-snug font-[550] text-no-text"
    >
      <CircleAlert aria-hidden="true" strokeWidth={2.2} className="mt-px size-[15px] shrink-0" />
      <p>{children}</p>
    </div>
  );
}
