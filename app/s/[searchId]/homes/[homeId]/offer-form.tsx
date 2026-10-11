import {
  acknowledgeDisclaimer,
  acknowledgeLabel,
  notAnOfferDisclaimer,
  offerVisibilityDisclaimer,
  sendToRealtorLabel,
} from "@/lib/copy";
import type { HomeDetail } from "@/lib/homes/commands";
import {
  acknowledgeOfferAction,
  createOfferAction,
  deleteOfferAction,
  sendOfferAction,
  updateOfferAction,
  withdrawOfferAction,
} from "./offer-actions";

function dollars(cents: number) {
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

const buttonClass = "inline-flex h-11 min-h-11 min-w-11 items-center justify-center";

const contingencies = [
  ["inspection", "Inspection"],
  ["financing", "Financing"],
  ["appraisal", "Appraisal"],
  ["saleOfCurrentHome", "Sale of current home"],
] as const;

export function OfferPanel({
  searchId,
  homeId,
  offer,
  can,
}: {
  searchId: string;
  homeId: string;
  offer: HomeDetail["offerIntent"];
  can: HomeDetail["can"];
}) {
  if (can.createOffer || can.editOffer) {
    return (
      <section className="flex flex-col gap-2">
        <form action={can.editOffer ? updateOfferAction : createOfferAction} className="flex flex-col gap-2">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <label htmlFor="offer-price">Offer price</label>
          <input
            id="offer-price"
            name="offerPrice"
            inputMode="decimal"
            defaultValue={offer ? dollars(offer.offerPriceCents) : ""}
          />
          {contingencies.map(([name, label]) => (
            <label key={name}>
              <input type="checkbox" name={name} defaultChecked={offer ? offer[name] : false} /> {label}
            </label>
          ))}
          <label htmlFor="contingency-other">Other contingency</label>
          <input
            id="contingency-other"
            name="contingencyOther"
            maxLength={500}
            defaultValue={offer?.contingencyOther ?? ""}
          />
          <label htmlFor="offer-note">Note</label>
          <textarea id="offer-note" name="note" maxLength={2000} defaultValue={offer?.note ?? ""} />
          <p>{offerVisibilityDisclaimer}</p>
          <p>{notAnOfferDisclaimer}</p>
          <button type="submit" className={buttonClass}>
            Save offer
          </button>
        </form>
        {can.sendOffer ? (
          <form action={sendOfferAction}>
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <button type="submit" className={buttonClass}>
              {sendToRealtorLabel}
            </button>
          </form>
        ) : null}
        {can.deleteOffer ? (
          <form action={deleteOfferAction}>
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <button type="submit" className={buttonClass}>
              Delete offer
            </button>
          </form>
        ) : null}
      </section>
    );
  }

  if (!offer) return null;

  return (
    <section className="flex flex-col gap-2">
      <p>{notAnOfferDisclaimer}</p>
      <p>{dollars(offer.offerPriceCents)}</p>
      {contingencies.map(([name, label]) => (offer[name] ? <p key={name}>{label}</p> : null))}
      {offer.contingencyOther ? <p>{offer.contingencyOther}</p> : null}
      {offer.note ? <p>{offer.note}</p> : null}
      {offer.ackNote ? <p>{offer.ackNote}</p> : null}
      {offer.acknowledgedByDisplayName ? <p>{offer.acknowledgedByDisplayName}</p> : null}
      {can.withdrawOffer ? (
        <form action={withdrawOfferAction}>
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <button type="submit" className={buttonClass}>
            Withdraw
          </button>
        </form>
      ) : null}
      {can.acknowledgeOffer ? (
        <form action={acknowledgeOfferAction} className="flex flex-col gap-2">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <label htmlFor="ack-note">Acknowledgement note</label>
          <textarea id="ack-note" name="ackNote" maxLength={2000} />
          <p>{acknowledgeDisclaimer}</p>
          <button type="submit" className={buttonClass}>
            {acknowledgeLabel}
          </button>
        </form>
      ) : null}
    </section>
  );
}
