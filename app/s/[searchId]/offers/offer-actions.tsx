"use client";

import Link from "next/link";
import { useTransition } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { offersCopy, type RealtorRef } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { confirmOfferAction, sendOfferAction, withdrawOfferAction, type OfferStepResult } from "./actions";
import { DraftSheet, type DraftTerms } from "./draft-sheet";

export type { DraftTerms };

// draft: the buyer's Send and Edit. withdraw: the buyer's Message and Withdraw on a sent or
// confirmed request. confirm: the realtor's Confirm on a sent request. none: Message, if any.
export type OfferActionsKind = "draft" | "withdraw" | "confirm" | "none";

const actionText = "text-sm";

// Says how a step went: the verb on success, the email warning when the mail didn't go out.
function report(result: OfferStepResult, done: string) {
  if (!result.ok) {
    toast.error(errorMessage(result.code));
    return false;
  }
  if (result.emailDelivered) toast(done);
  else toast(done, { description: offersCopy.toast.emailFailed });
  return true;
}

function MessageLink({ message, grow }: { message: { label: string; href: string }; grow: boolean }) {
  return (
    <Button asChild variant="secondary" className={grow ? `flex-1 ${actionText}` : `px-4 ${actionText}`}>
      <Link href={message.href}>{message.label}</Link>
    </Button>
  );
}

export function OfferActions({
  searchId,
  homeId,
  street,
  kind,
  message,
  waitingOn,
  draft,
}: {
  searchId: string;
  homeId: string;
  street: string;
  kind: OfferActionsKind;
  message: { label: string; href: string } | null;
  waitingOn: RealtorRef;
  draft: DraftTerms | null;
}) {
  const [pending, startTransition] = useTransition();

  if (kind === "draft" && draft) {
    return (
      <div className="mt-3.5 flex gap-2">
        <Button
          pending={pending}
          className={`flex-1 font-[650] ${actionText}`}
          onClick={() =>
            startTransition(async () => {
              report(await sendOfferAction(searchId, homeId), offersCopy.toast.sent(waitingOn));
            })
          }
        >
          {offersCopy.send(waitingOn)}
        </Button>
        <DraftSheet searchId={searchId} homeId={homeId} street={street} draft={draft} waitingOn={waitingOn} />
      </div>
    );
  }

  if (kind === "withdraw") {
    return (
      <div className="mt-3.5 flex gap-2">
        {message ? <MessageLink message={message} grow /> : null}
        <ConfirmDialog
          title={offersCopy.withdrawDialog.title}
          body={offersCopy.withdrawDialog.body(waitingOn)}
          confirmLabel={offersCopy.withdrawDialog.confirm}
          trigger={
            <Button variant="destructive" className={`px-3.5 ${actionText}`}>
              {offersCopy.withdraw}
            </Button>
          }
          onConfirm={async () => {
            const result = await withdrawOfferAction(searchId, homeId);
            // A failure keeps the dialog open so they can try again.
            if (!report(result, offersCopy.toast.withdrawn)) throw new Error("withdraw failed");
          }}
        />
      </div>
    );
  }

  if (kind === "confirm") {
    return (
      <div className="mt-3.5 flex gap-2">
        <Button
          pending={pending}
          className={`flex-1 font-[650] ${actionText}`}
          onClick={() =>
            startTransition(async () => {
              report(await confirmOfferAction(searchId, homeId), offersCopy.toast.confirmed);
            })
          }
        >
          {offersCopy.confirm}
        </Button>
        {message ? <MessageLink message={message} grow={false} /> : null}
      </div>
    );
  }

  if (!message) return null;
  return (
    <div className="mt-3.5 flex gap-2">
      <MessageLink message={message} grow />
    </div>
  );
}
