"use client";

import { useActionState, useId, useState } from "react";
import { deleteDraftAction, saveDraftAction, type DraftFormResult } from "@/app/s/[searchId]/offers/actions";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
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
import { offersCopy, type RealtorRef } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";

export type DraftTerms = {
  priceCents: number;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string;
  note: string;
};

type Flag = "inspection" | "financing" | "appraisal" | "saleOfCurrentHome";

const flags: readonly Flag[] = ["inspection", "financing", "appraisal", "saleOfCurrentHome"];

function dollars(cents: number) {
  const whole = Math.trunc(cents / 100).toLocaleString("en-US");
  const fraction = cents % 100;
  return fraction === 0 ? whole : `${whole}.${String(fraction).padStart(2, "0")}`;
}

// The buyer's Edit on a draft, on its Offers card and on the home page: the draft's terms in a
// sheet, saved with Save draft, with Delete draft behind a confirm.
// The fields live here, above SheetContent, so they survive an error and a phone rotation.
export function DraftSheet({
  searchId,
  homeId,
  street,
  draft,
  waitingOn,
}: {
  searchId: string;
  homeId: string;
  street: string;
  draft: DraftTerms;
  waitingOn: RealtorRef;
}) {
  const id = useId();
  const copy = offersCopy.draftSheet;
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(() => dollars(draft.priceCents));
  const [picked, setPicked] = useState<Record<Flag, boolean>>({
    inspection: draft.inspection,
    financing: draft.financing,
    appraisal: draft.appraisal,
    saleOfCurrentHome: draft.saleOfCurrentHome,
  });
  const [other, setOther] = useState(draft.contingencyOther);
  const [note, setNote] = useState(draft.note);

  const [state, formAction, saving] = useActionState(async (previous: DraftFormResult | null, formData: FormData) => {
    const result = await saveDraftAction(previous, formData);
    if (result.ok) {
      setOpen(false);
      toast(offersCopy.toast.saved);
    }
    return result;
  }, null);

  const priceError = state && !state.ok && state.field === "offerPrice" ? errorMessage(state.code) : null;
  const formError = state && !state.ok && !state.field ? errorMessage(state.code) : null;

  // Each opening starts from the saved draft: edits from a sheet closed without saving don't come back.
  const openSheet = (next: boolean) => {
    if (next) {
      setPrice(dollars(draft.priceCents));
      setPicked({
        inspection: draft.inspection,
        financing: draft.financing,
        appraisal: draft.appraisal,
        saleOfCurrentHome: draft.saleOfCurrentHome,
      });
      setOther(draft.contingencyOther);
      setNote(draft.note);
    }
    setOpen(next);
  };

  return (
    <Sheet open={open} onOpenChange={openSheet}>
      <SheetTrigger asChild>
        <Button variant="secondary" className="px-4 text-sm">
          {offersCopy.edit}
        </Button>
      </SheetTrigger>
      <SheetContent className="md:max-w-lg">
        <SheetHeader>
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription>{street}</SheetDescription>
        </SheetHeader>
        <form action={formAction} noValidate className="flex min-h-0 flex-1 flex-col">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <div className="flex flex-col gap-5 px-5 pt-2 md:px-0">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-price`}>{copy.price}</Label>
              <div className="relative">
                <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted">
                  $
                </span>
                <Input
                  id={`${id}-price`}
                  name="offerPrice"
                  inputMode="decimal"
                  autoComplete="off"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  aria-invalid={priceError ? true : undefined}
                  aria-describedby={priceError ? `${id}-price-error` : undefined}
                  className="pl-7 tabular-nums"
                />
              </div>
              {priceError ? (
                <p id={`${id}-price-error`} className="text-sm text-no-text">
                  {priceError}
                </p>
              ) : null}
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-ink">{copy.contingencies}</legend>
              <div className="flex flex-wrap gap-2">
                {flags.map((flag) => (
                  <ToggleChip
                    key={flag}
                    pressed={picked[flag]}
                    onPressedChange={(next) => setPicked((current) => ({ ...current, [flag]: next }))}
                  >
                    {offersCopy.contingencies[flag]}
                  </ToggleChip>
                ))}
              </div>
              {flags.map((flag) => (picked[flag] ? <input key={flag} type="hidden" name={flag} value="on" /> : null))}
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-other`}>{copy.other}</Label>
              <Input
                id={`${id}-other`}
                name="contingencyOther"
                maxLength={500}
                placeholder={copy.otherPlaceholder}
                value={other}
                onChange={(event) => setOther(event.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-note`}>{copy.note(waitingOn)}</Label>
              <Textarea
                id={`${id}-note`}
                name="note"
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            <p className="text-[13px] text-muted">{copy.disclaimer(waitingOn)}</p>
            {formError ? (
              <p role="alert" className="rounded-control bg-no-tint px-3 py-2 text-sm text-no-text">
                {formError}
              </p>
            ) : null}
          </div>
          <SheetFooter className="md:mt-6">
            <Button type="submit" size="lg" pending={saving} className="w-full md:w-auto">
              {copy.save}
            </Button>
            <ConfirmDialog
              title={copy.deleteTitle}
              body={copy.deleteBody}
              confirmLabel={copy.delete}
              cancelLabel={copy.keep}
              trigger={
                <Button type="button" variant="destructive" className="w-full md:order-first md:mr-auto md:w-auto">
                  {copy.delete}
                </Button>
              }
              onConfirm={async () => {
                const result = await deleteDraftAction(searchId, homeId);
                if (!result.ok) {
                  toast.error(errorMessage(result.code));
                  throw new Error("delete failed");
                }
                setOpen(false);
                toast(offersCopy.toast.deleted);
              }}
            />
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
