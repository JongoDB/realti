import { offersCopy, type RealtorRef } from "../copy/rest";
import { personName, type NamedPerson } from "../names";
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

// Who confirmed: "you" for the realtor reading their own confirm, else that realtor's name, else
// whoever the request waits on. A search can have two realtors, so the confirm names one.
export function confirmedByName(
  offer: Pick<OfferIntentView, "acknowledgedByUserId" | "acknowledgedByDisplayName">,
  waitingOn: RealtorRef,
  viewerId: string,
): string {
  if (offer.acknowledgedByUserId != null && offer.acknowledgedByUserId === viewerId) return "you";
  return offer.acknowledgedByDisplayName ?? waitingOn.name;
}

// Who can see a draft, for "Only you and Pat can see a draft.": the buyer and the partners, in the
// order given, with the viewer (one of them, since only they see drafts) first as "you".
export function draftReaderNames(
  members: readonly (NamedPerson & { userId: string; role: string })[],
  viewerId: string,
): string[] {
  const readers = members.filter((member) => member.role === "buyer" || member.role === "partner");
  const others = readers.filter((member) => member.userId !== viewerId).map(personName);
  return readers.some((member) => member.userId === viewerId) ? ["you", ...others] : others;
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
