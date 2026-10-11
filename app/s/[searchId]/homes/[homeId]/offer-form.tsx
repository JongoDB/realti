"use client";

import { useState } from "react";
import {
  acknowledgeDisclaimer,
  acknowledgeLabel,
  notAnOfferDisclaimer,
  offerVisibilityDisclaimer,
  sendToRealtorLabel,
} from "@/lib/copy";
import type { HomeDetail } from "@/lib/homes/commands";
import { formatMoney } from "@/lib/money";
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

function priceCents(raw: string): number | null {
  const text = raw.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [wholeRaw, frac = ""] = text.replaceAll(",", "").split(".");
  const whole = Number(wholeRaw);
  const fraction = Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) return null;
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

function storedText(value: string) {
  const text = value.trim();
  return text ? text : null;
}

const buttonClass = "inline-flex h-11 min-h-11 min-w-11 items-center justify-center";
const primaryClass = `${buttonClass} primary`;
const dangerClass = `${buttonClass} danger`;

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
  const [price, setPrice] = useState(offer ? dollars(offer.offerPriceCents) : "");
  const [inspection, setInspection] = useState(offer?.inspection ?? false);
  const [financing, setFinancing] = useState(offer?.financing ?? false);
  const [appraisal, setAppraisal] = useState(offer?.appraisal ?? false);
  const [saleOfCurrentHome, setSaleOfCurrentHome] = useState(offer?.saleOfCurrentHome ?? false);
  const [contingencyOther, setContingencyOther] = useState(offer?.contingencyOther ?? "");
  const [note, setNote] = useState(offer?.note ?? "");
  const flags = { inspection, financing, appraisal, saleOfCurrentHome };
  const setFlag = {
    inspection: setInspection,
    financing: setFinancing,
    appraisal: setAppraisal,
    saleOfCurrentHome: setSaleOfCurrentHome,
  };
  // Send posts the saved row. Keep it off while the inputs still differ from that row.
  const sendReady =
    offer != null &&
    priceCents(price) === offer.offerPriceCents &&
    inspection === offer.inspection &&
    financing === offer.financing &&
    appraisal === offer.appraisal &&
    saleOfCurrentHome === offer.saleOfCurrentHome &&
    storedText(contingencyOther) === offer.contingencyOther &&
    storedText(note) === offer.note;

  if (can.createOffer || can.editOffer) {
    return (
      <section className="flex flex-col gap-2">
        <form action={can.editOffer ? updateOfferAction : createOfferAction} className="flex flex-col gap-2">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <div className="field">
            <label htmlFor="offer-price">Offer price</label>
            <input
              id="offer-price"
              name="offerPrice"
              inputMode="decimal"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
            />
          </div>
          {contingencies.map(([name, label]) => (
            <label key={name}>
              <input
                type="checkbox"
                name={name}
                checked={flags[name]}
                onChange={(event) => setFlag[name](event.target.checked)}
              />{" "}
              {label}
            </label>
          ))}
          <div className="field">
            <label htmlFor="contingency-other">Other contingency</label>
            <input
              id="contingency-other"
              name="contingencyOther"
              maxLength={500}
              value={contingencyOther}
              onChange={(event) => setContingencyOther(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="offer-note">Note</label>
            <textarea
              id="offer-note"
              name="note"
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <p>{offerVisibilityDisclaimer}</p>
          <p>{notAnOfferDisclaimer}</p>
          <button type="submit" className={primaryClass}>
            Save offer
          </button>
        </form>
        {can.sendOffer ? (
          <form action={sendOfferAction}>
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <button type="submit" className={primaryClass} disabled={!sendReady}>
              {sendToRealtorLabel}
            </button>
          </form>
        ) : null}
        {can.deleteOffer ? (
          <form action={deleteOfferAction}>
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <button type="submit" className={dangerClass}>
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
      <p className="price">{formatMoney(offer.offerPriceCents)}</p>
      {contingencies.map(([name, label]) => (offer[name] ? <p key={name}>{label}</p> : null))}
      {offer.contingencyOther ? <p>{offer.contingencyOther}</p> : null}
      {offer.note ? <p>{offer.note}</p> : null}
      {offer.ackNote ? <p>{offer.ackNote}</p> : null}
      {offer.acknowledgedByDisplayName ? <p>{offer.acknowledgedByDisplayName}</p> : null}
      {can.withdrawOffer ? (
        <form action={withdrawOfferAction}>
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <button type="submit" className={dangerClass}>
            Withdraw
          </button>
        </form>
      ) : null}
      {can.acknowledgeOffer ? (
        <form action={acknowledgeOfferAction} className="flex flex-col gap-2">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <div className="field">
            <label htmlFor="ack-note">Acknowledgement note</label>
            <textarea id="ack-note" name="ackNote" maxLength={2000} />
          </div>
          <p>{acknowledgeDisclaimer}</p>
          <button type="submit" className={primaryClass}>
            {acknowledgeLabel}
          </button>
        </form>
      ) : null}
    </section>
  );
}
