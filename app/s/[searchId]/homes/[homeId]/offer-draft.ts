import type { OfferIntentView } from "@/lib/offers/read";

// The offer sheet's values. A plain module, so the server page can fill them in.
export type OfferDraft = {
  price: string;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string;
  note: string;
};

function dollars(cents: number) {
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

// The sheet's starting values: the draft's terms, or blank.
export function offerDraftFrom(offer: OfferIntentView | null): OfferDraft {
  const draft = offer?.status === "draft" ? offer : null;
  return {
    price: draft ? dollars(draft.offerPriceCents) : "",
    inspection: draft?.inspection ?? false,
    financing: draft?.financing ?? false,
    appraisal: draft?.appraisal ?? false,
    saleOfCurrentHome: draft?.saleOfCurrentHome ?? false,
    contingencyOther: draft?.contingencyOther ?? "",
    note: draft?.note ?? "",
  };
}
