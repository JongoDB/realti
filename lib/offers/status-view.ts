import { firstName, offersCopy, type RealtorRef } from "../copy/rest";
import type { OfferIntentView } from "./read";

// How a request's status reads wherever it shows: the Offers card and the home page's request
// card (docs/specs/ui-overhaul.md § Offers). One source, so the two screens say the same thing.

export type OfferPillTone = "draft" | "waiting" | "confirmed" | "withdrawn";
export type OfferPill = { tone: OfferPillTone; label: string };
// A null date has not happened yet.
export type OfferStep = { label: string; date: string | null };

type StatusFields = Pick<
  OfferIntentView,
  "status" | "createdAt" | "sentAt" | "acknowledgedAt" | "acknowledgedByDisplayName" | "withdrawnAt"
>;

// Who confirmed: "you" for the realtor reading their own confirm, else that realtor's first name,
// else whoever the request waits on. A search can have two realtors, so the confirm names one.
export function confirmedByName(
  offer: Pick<OfferIntentView, "acknowledgedByDisplayName">,
  waitingOn: RealtorRef,
  viewer: { realtor: boolean; name: string },
): string {
  const by = offer.acknowledgedByDisplayName;
  if (viewer.realtor && by === viewer.name) return "you";
  return by ? firstName(by, by) : waitingOn.name;
}

export function offerPill(offer: Pick<OfferIntentView, "status">, waitingOn: RealtorRef, confirmedBy: string): OfferPill {
  if (offer.status === "draft") return { tone: "draft", label: offersCopy.status.draft };
  if (offer.status === "sent") return { tone: "waiting", label: offersCopy.status.sent(waitingOn) };
  if (offer.status === "acknowledged") return { tone: "confirmed", label: offersCopy.status.acknowledged(confirmedBy) };
  return { tone: "withdrawn", label: offersCopy.status.withdrawn };
}

// Saved, Sent to <realtor>, <realtor> confirms, each with its date. A draft has none: nothing has
// happened yet (docs/mockups/Offers.dc.html). A request withdrawn before a confirm ends on
// Withdrawn.
export function offerSteps(
  offer: StatusFields,
  waitingOn: RealtorRef,
  confirmedBy: string,
  day: (iso: string | null) => string | null,
): OfferStep[] | null {
  if (offer.status === "draft") return null;
  return [
    { label: offersCopy.steps.saved, date: day(offer.createdAt) },
    { label: offersCopy.steps.sent(waitingOn), date: day(offer.sentAt) },
    offer.status === "withdrawn" && !offer.acknowledgedAt
      ? { label: offersCopy.steps.withdrawn, date: day(offer.withdrawnAt) }
      : {
          label: offersCopy.steps.confirms(
            offer.acknowledgedAt ? { name: confirmedBy, you: confirmedBy === "you" } : waitingOn,
          ),
          date: day(offer.acknowledgedAt),
        },
  ];
}
