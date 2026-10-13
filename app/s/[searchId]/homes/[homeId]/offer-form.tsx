"use client";

import { useActionState, useId, useState, useTransition, type ReactElement } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { OfferProgress, OfferStatusPill } from "@/components/realti/offer-status";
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
import { toast } from "@/components/ui/toaster";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { offerEmailFailed, offerVisibilityDisclaimer } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { offersCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import type { HomeDetail } from "@/lib/homes/commands";
import { formatMoney } from "@/lib/money";
import type { OfferIntentView } from "@/lib/offers/read";
import type { OfferPill, OfferStep } from "@/lib/offers/status-view";
import { useDetail } from "./detail-state";
import type { OfferDraft } from "./offer-draft";
import {
  acknowledgeOfferRequestAction,
  deleteOfferRequestAction,
  saveOfferRequestAction,
  sendOfferRequestAction,
  withdrawOfferRequestAction,
  type OfferRequestResult,
  type OfferRequestState,
} from "./offer-actions";

const contingencies = [
  ["inspection", "Inspection"],
  ["financing", "Financing"],
  ["appraisal", "Appraisal"],
  ["saleOfCurrentHome", "Sale of current home"],
] as const;

function announce(result: OfferRequestResult, done: string) {
  if (!result.ok) {
    toast.error(errorMessage(result.code));
    return;
  }
  toast(done);
  if (!result.emailDelivered) toast.warning(offerEmailFailed);
}

// The offer form in a sheet (docs/specs/ui-overhaul.md § Home detail): price, contingency chips,
// a note, then Save draft or Send to <realtor>. The values live above the sheet (useDetail), so
// they survive a resize and every trigger shares them.
export function OfferSheet({ trigger, editing = false }: { trigger: ReactElement; editing?: boolean }) {
  const { searchId, homeId, realtor, offerDraft, setOfferDraft } = useDetail();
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
      announce(result, result.status === "sent" ? detailCopy.sentTo(realtor) : detailCopy.draftSaved);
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
          <SheetTitle>{editing ? detailCopy.editRequestTitle : detailCopy.offerSheetTitle(realtor)}</SheetTitle>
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
              disabled={pending && intent !== "send"}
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
export function OfferAskCard() {
  const { realtor } = useDetail();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="rounded-card bg-brand px-4 py-[18px] text-white lg:hidden">
      <h2 id={titleId} className="font-display text-[19px] font-bold tracking-[-0.02em]">
        {detailCopy.offerTitle}
      </h2>
      <p className="mt-1.5 mb-3.5 text-sm leading-normal text-white/85">{detailCopy.offerBody(realtor)}</p>
      <OfferSheet
        trigger={
          <Button variant="inverse" size="lg" className="w-full font-[650]">
            {detailCopy.askToWrite(realtor)}
          </Button>
        }
      />
    </section>
  );
}

export function OfferAskButton() {
  const { realtor } = useDetail();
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
  // Who the request goes to, as the disclaimer names them: <realtor>, or "you" for the realtor.
  addressee: string;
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
    if (result?.ok) announce(result, offersCopy.toast.confirmed);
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

// A home that has a request shows where it stands instead of the ask card (spec § Offers).
// Each role sees what docs/specs/shared-search.md allows: the server already left out what the
// viewer may not see, and can carries what they may do.
export function OfferStatusCard({
  offer,
  view,
  can,
  household,
}: {
  offer: OfferIntentView;
  view: OfferStatusView;
  can: HomeDetail["can"];
  household: boolean;
}) {
  const { searchId, homeId, realtor } = useDetail();
  const titleId = useId();
  const [sending, startSend] = useTransition();
  const chips: string[] = contingencies.filter(([name]) => offer[name]).map(([, label]) => label);
  if (offer.contingencyOther) chips.push(offer.contingencyOther);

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
      <ul aria-label={detailCopy.contingencies} className="mt-3 flex flex-wrap gap-1.5">
        {(chips.length > 0 ? chips : [detailCopy.noContingencies]).map((chip) => (
          <li key={chip} className="flex h-7 items-center rounded-full bg-chip px-2.5 text-[13px] text-ink">
            {chip}
          </li>
        ))}
      </ul>
      {offer.note ? <p className="mt-3 text-sm leading-[1.45] whitespace-pre-line">{offer.note}</p> : null}
      {offer.ackNote ? (
        <p className="mt-3 text-sm leading-[1.45]">
          <b className="font-[650]">{detailCopy.realtorNote(view.noteBy)}</b>{" "}
          {offer.ackNote}
        </p>
      ) : null}
      {view.draftNote ? <p className="mt-3 text-[13px] text-muted">{view.draftNote}</p> : null}
      {view.steps ? <OfferProgress steps={view.steps} ended={offer.status === "withdrawn"} className="mt-3.5" /> : null}
      {can.editOffer ? <p className="mt-3 text-[13px] text-muted">{offerVisibilityDisclaimer}</p> : null}
      <p className="mt-3 text-xs leading-normal text-muted">{detailCopy.offerDisclaimer(view.addressee)}</p>
      {can.editOffer || can.sendOffer || can.deleteOffer || can.withdrawOffer ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {can.sendOffer ? (
            <Button
              pending={sending}
              onClick={() =>
                startSend(async () => announce(await sendOfferRequestAction(searchId, homeId), detailCopy.sentTo(realtor)))
              }
            >
              {detailCopy.sendTo(realtor)}
            </Button>
          ) : null}
          {can.editOffer ? (
            <OfferSheet editing trigger={<Button variant="secondary">{detailCopy.editRequest}</Button>} />
          ) : null}
          {can.deleteOffer ? (
            <ConfirmDialog
              title={detailCopy.deleteDraftTitle}
              body={detailCopy.deleteDraftBody(realtor)}
              confirmLabel={detailCopy.deleteDraft}
              trigger={<Button variant="destructive">{detailCopy.deleteDraft}</Button>}
              onConfirm={async () => {
                const result = await deleteOfferRequestAction(searchId, homeId);
                announce(result, detailCopy.draftDeleted);
                if (!result.ok) throw new Error(result.code);
              }}
            />
          ) : null}
          {can.withdrawOffer ? (
            <ConfirmDialog
              title={detailCopy.withdrawTitle}
              body={detailCopy.withdrawBody(realtor)}
              confirmLabel={detailCopy.withdraw}
              trigger={
                <Button variant="secondary" className="text-no-text">
                  {detailCopy.withdraw}
                </Button>
              }
              onConfirm={async () => {
                const result = await withdrawOfferRequestAction(searchId, homeId);
                announce(result, detailCopy.withdrawn);
                if (!result.ok) throw new Error(result.code);
              }}
            />
          ) : null}
        </div>
      ) : null}
      {can.acknowledgeOffer ? <ConfirmForm buyer={view.buyer} /> : null}
    </section>
  );
}
