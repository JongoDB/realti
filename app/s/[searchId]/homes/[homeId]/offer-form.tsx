"use client";

import Link from "next/link";
import { useActionState, useId, useState, type ReactElement } from "react";
import { OfferActions, reportOfferStep } from "@/components/realti/offer-actions";
import { OfferChips, OfferProgress, OfferStatusPill } from "@/components/realti/offer-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { offerVisibilityDisclaimer } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { offersCopy, type RealtorRef } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import type { HomeDetail } from "@/lib/homes/commands";
import { formatMoney } from "@/lib/money";
import type { OfferIntentView } from "@/lib/offers/read";
import { offerChips, type OfferPill, type OfferStep } from "@/lib/offers/status-view";
import { inviteRealtorHref } from "@/lib/search-nav";
import { useDetail } from "./detail-state";
import type { OfferDraft } from "./offer-draft";
import { acknowledgeOfferRequestAction, saveOfferRequestAction, type OfferRequestState } from "./offer-actions";

const contingencies = (["inspection", "financing", "appraisal", "saleOfCurrentHome"] as const).map(
  (name) => [name, offersCopy.contingencies[name]] as const,
);

// The offer form in a sheet (docs/specs/ui-overhaul.md § Home detail): price, contingency chips,
// a note, then Save draft or Send to <realtor>. The values live above the sheet (useDetail), so
// they survive a resize and every trigger shares them. A draft, once saved, is edited the way
// Offers edits it (OfferActions). With no realtor in the search it is Start a draft: Send waits.
export function OfferSheet({ trigger }: { trigger: ReactElement }) {
  const { searchId, homeId, realtor, hasRealtor, offerDraft, setOfferDraft } = useDetail();
  const sendHelpId = useId();
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<"save" | "send">("save");
  const priceId = useId();
  const priceErrorId = useId();
  const otherId = useId();
  const noteId = useId();
  const [state, formAction, pending] = useActionState(async (previous: OfferRequestState, formData: FormData) => {
    const result = await saveOfferRequestAction(previous, formData);
    if (result?.ok) {
      setOpen(false);
      reportOfferStep(result, result.status === "sent" ? detailCopy.sentTo(realtor) : detailCopy.draftSaved);
    }
    return result;
  }, null);
  const failed = state && !state.ok ? state : null;
  const priceError = failed?.field === "offerPrice" ? errorMessage(failed.code) : null;
  const formError = failed && failed.field !== "offerPrice" ? errorMessage(failed.code) : null;
  const set = <K extends keyof OfferDraft>(key: K, value: OfferDraft[K]) =>
    setOfferDraft((draft) => ({ ...draft, [key]: value }));

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{hasRealtor ? detailCopy.offerSheetTitle(realtor) : detailCopy.startDraft}</SheetTitle>
          <SheetDescription>{detailCopy.offerDisclaimer(realtor)}</SheetDescription>
        </SheetHeader>
        <form action={formAction} className="contents">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          {contingencies.map(([name]) =>
            offerDraft[name] ? <input key={name} type="hidden" name={name} value="on" /> : null,
          )}
          <div className="flex flex-col gap-5 px-5 pt-2 md:px-0 md:pt-0">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={priceId}>{detailCopy.yourPrice}</Label>
              <div className="relative">
                <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
                  $
                </span>
                <Input
                  id={priceId}
                  name="offerPrice"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  value={offerDraft.price}
                  onChange={(event) => set("price", event.target.value)}
                  aria-invalid={priceError ? true : undefined}
                  aria-describedby={priceError ? priceErrorId : undefined}
                  className="pl-7 tabular-nums"
                />
              </div>
              {priceError ? (
                <p id={priceErrorId} role="alert" className="text-sm text-no-text">
                  {priceError}
                </p>
              ) : null}
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-ink">{detailCopy.contingencies}</legend>
              <div className="flex flex-wrap gap-2">
                {contingencies.map(([name, label]) => (
                  <ToggleChip key={name} pressed={offerDraft[name]} onPressedChange={(pressed) => set(name, pressed)}>
                    {label}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={otherId}>{detailCopy.otherContingency}</Label>
              <Input
                id={otherId}
                name="contingencyOther"
                maxLength={500}
                value={offerDraft.contingencyOther}
                onChange={(event) => set("contingencyOther", event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={noteId}>{detailCopy.noteForRealtor(realtor)}</Label>
              <Textarea
                id={noteId}
                name="note"
                rows={3}
                maxLength={2000}
                value={offerDraft.note}
                onChange={(event) => set("note", event.target.value)}
                className="min-h-20"
              />
            </div>
            <p className="text-[13px] text-muted">{offerVisibilityDisclaimer}</p>
            {hasRealtor ? null : (
              <p id={sendHelpId} className="text-[13px] font-semibold text-ink">
                {offersCopy.inviteBeforeSending}
              </p>
            )}
            {formError ? (
              <p role="alert" className="text-sm text-no-text">
                {formError}
              </p>
            ) : null}
          </div>
          <SheetFooter>
            <Button
              type="submit"
              name="intent"
              value="save"
              variant="secondary"
              pending={pending && intent === "save"}
              disabled={pending && intent !== "save"}
              onClick={() => setIntent("save")}
            >
              {detailCopy.saveDraft}
            </Button>
            <Button
              type="submit"
              name="intent"
              value="send"
              pending={pending && intent === "send"}
              disabled={!hasRealtor || (pending && intent !== "send")}
              aria-describedby={hasRealtor ? undefined : sendHelpId}
              onClick={() => setIntent("send")}
            >
              {detailCopy.sendTo(realtor)}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

// Phone: the brand card under the conversation (Detail.dc.html). Desktop asks from the panel.
// With no realtor in the search, both ask the buyer to invite one, and offer Start a draft.
export function OfferAskCard() {
  const { searchId, realtor, hasRealtor } = useDetail();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="rounded-card bg-brand px-4 py-[18px] text-white lg:hidden">
      <h2 id={titleId} className="font-display text-[19px] font-bold tracking-[-0.02em]">
        {detailCopy.offerTitle}
      </h2>
      <p className="mt-1.5 mb-3.5 text-sm leading-normal text-white/85">
        {hasRealtor ? detailCopy.offerBody(realtor) : detailCopy.inviteRealtorBody}
      </p>
      {hasRealtor ? (
        <OfferSheet
          trigger={
            <Button variant="inverse" size="lg" className="w-full font-[650]">
              {detailCopy.askToWrite(realtor)}
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          <Button asChild variant="inverse" size="lg" className="w-full font-[650]">
            <Link href={inviteRealtorHref(searchId)}>{detailCopy.inviteRealtor}</Link>
          </Button>
          <OfferSheet
            trigger={
              <Button
                variant="ghost"
                size="lg"
                className="w-full border border-white/60 font-[650] text-white hover:bg-white/10 focus-visible:outline-white"
              >
                {detailCopy.startDraft}
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}

export function OfferAskButton() {
  const { searchId, realtor, hasRealtor } = useDetail();
  if (!hasRealtor) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm leading-normal text-muted">{detailCopy.inviteRealtorBody}</p>
        <Button asChild size="lg" className="h-[50px] w-full font-[650]">
          <Link href={inviteRealtorHref(searchId)}>{detailCopy.inviteRealtor}</Link>
        </Button>
        <OfferSheet
          trigger={
            <Button variant="secondary" size="lg" className="w-full font-[650]">
              {detailCopy.startDraft}
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <OfferSheet
      trigger={
        <Button size="lg" className="h-[50px] w-full font-[650]">
          {detailCopy.askToWrite(realtor)}
        </Button>
      }
    />
  );
}

// Where a request stands, worded as the Offers screen words it (lib/offers/status-view.ts): the
// status pill, the progress line, and the realtor's "you".
export type OfferStatusView = {
  pill: OfferPill;
  steps: OfferStep[] | null;
  // "Only Bea and Pat can see a draft." on a draft.
  draftNote: string | null;
  // Who the request goes to: <realtor>, or "you" for the realtor.
  waitingOn: RealtorRef;
  // The buyer's first name, for the realtor's Confirm.
  buyer: string;
  // Who wrote the confirm's note, as its label reads: "Rae", or "You" for that realtor.
  noteBy: string;
};

// The realtor's Confirm (docs/specs/ui-overhaul.md § Offers): an optional note for the buyer, then
// Confirm. It is the state machine's acknowledge.
function ConfirmForm({ buyer }: { buyer: string }) {
  const { searchId, homeId } = useDetail();
  const [ackNote, setAckNote] = useState("");
  const noteId = useId();
  const errorId = useId();
  const [state, formAction, pending] = useActionState(async (previous: OfferRequestState, formData: FormData) => {
    const result = await acknowledgeOfferRequestAction(previous, formData);
    if (result?.ok) reportOfferStep(result, offersCopy.toast.confirmed);
    return result;
  }, null);
  const error = state && !state.ok ? errorMessage(state.code) : null;
  return (
    <form action={formAction} className="mt-4 flex flex-col gap-2">
      <input type="hidden" name="searchId" value={searchId} />
      <input type="hidden" name="homeId" value={homeId} />
      <Label htmlFor={noteId}>{detailCopy.confirmNoteLabel(buyer)}</Label>
      <Textarea
        id={noteId}
        name="ackNote"
        rows={2}
        maxLength={2000}
        value={ackNote}
        onChange={(event) => setAckNote(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="min-h-16"
      />
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-no-text">
          {error}
        </p>
      ) : null}
      <p className="text-[13px] text-muted">{offersCopy.confirmNote(buyer)}</p>
      <Button type="submit" pending={pending} className="self-start">
        {offersCopy.confirm}
      </Button>
    </form>
  );
}

// A home that has a request shows where it stands instead of the ask card (spec § Offers), with
// the Offers card's chips and actions. Each role sees what docs/specs/shared-search.md allows: the
// server already left out what the viewer may not see, and can carries what they may do.
export function OfferStatusCard({
  offer,
  view,
  can,
  household,
  street,
}: {
  offer: OfferIntentView;
  view: OfferStatusView;
  can: HomeDetail["can"];
  household: boolean;
  street: string;
}) {
  const { searchId, homeId, hasRealtor } = useDetail();
  const titleId = useId();
  const kind = can.sendOffer ? "draft" : can.withdrawOffer ? "withdraw" : "none";

  return (
    <section aria-labelledby={titleId} className="rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="font-display text-[19px] font-bold tracking-[-0.02em]">
          {detailCopy.requestTitle}
        </h2>
        <OfferStatusPill pill={view.pill} className="max-w-full" />
      </div>
      <div className="mt-3 text-xs text-muted">{household ? detailCopy.yourPrice : detailCopy.requestedPrice}</div>
      <div className="font-display text-[26px] leading-tight font-bold tracking-[-0.025em] tabular-nums">
        {formatMoney(offer.offerPriceCents)}
      </div>
      <OfferChips chips={offerChips(offer)} className="mt-3" />
      {offer.note ? <p className="mt-3 text-sm leading-[1.45] whitespace-pre-line">{offer.note}</p> : null}
      {offer.ackNote ? (
        <p className="mt-3 text-sm leading-[1.45]">
          <b className="font-[650]">{detailCopy.realtorNote(view.noteBy)}</b> {offer.ackNote}
        </p>
      ) : null}
      {view.draftNote ? <p className="mt-3 text-[13px] text-muted">{view.draftNote}</p> : null}
      {view.steps ? <OfferProgress steps={view.steps} ended={offer.status === "withdrawn"} className="mt-3.5" /> : null}
      {can.editOffer ? <p className="mt-3 text-[13px] text-muted">{offerVisibilityDisclaimer}</p> : null}
      <p className="mt-3 text-xs leading-normal text-muted">{detailCopy.offerDisclaimer(view.waitingOn.name)}</p>
      <OfferActions
        searchId={searchId}
        homeId={homeId}
        street={street}
        kind={kind}
        message={null}
        waitingOn={view.waitingOn}
        hasRealtor={hasRealtor}
        draft={
          kind === "draft"
            ? {
                priceCents: offer.offerPriceCents,
                inspection: offer.inspection,
                financing: offer.financing,
                appraisal: offer.appraisal,
                saleOfCurrentHome: offer.saleOfCurrentHome,
                contingencyOther: offer.contingencyOther ?? "",
                note: offer.note ?? "",
              }
            : null
        }
      />
      {can.acknowledgeOffer ? <ConfirmForm buyer={view.buyer} /> : null}
    </section>
  );
}
