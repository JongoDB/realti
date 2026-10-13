"use client";

import { useState } from "react";
import type { TraitFacts } from "@/lib/brief/model";
import type { ExtractedFacts } from "@/lib/listings/extract";
import { previewListingAction } from "../actions";
import { FactFields, type FactDefaults } from "../fact-fields";
import { ListingUrlField } from "./url-field";

const fieldNames = [
  "addressLine",
  "city",
  "state",
  "zip",
  "price",
  "hoa",
  "tax",
  "beds",
  "baths",
  "sqft",
  "stories",
  "lotSqft",
  "yearBuilt",
  "daysOnMarket",
  "propertyType",
  "status",
  "parkingSpaces",
  "garage",
  "summary",
  "hvac",
  "foundation",
  "garageStalls",
  "neighbors",
  "hoaPresence",
  "subdivision",
  "jurisdiction",
  "carpet",
  "road",
  "outbuilding",
  "fenced",
  "finishedBasement",
  "appliances",
] as const satisfies readonly (keyof FactDefaults)[];

function dollars(cents: number | undefined) {
  if (cents == null) return "";
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, "0")}`;
}

function textOf(value: string | number | boolean | null | undefined) {
  if (value == null) return "";
  return String(value);
}

function extractedDefaults(facts: ExtractedFacts, traits: TraitFacts): FactDefaults {
  return {
    addressLine: facts.addressLine ?? "",
    city: facts.city ?? "",
    state: facts.state ?? "",
    zip: facts.zip ?? "",
    price: dollars(facts.priceCents),
    hoa: dollars(facts.hoaMonthlyCents),
    tax: dollars(facts.taxAnnualCents),
    beds: textOf(facts.beds),
    baths: textOf(facts.baths),
    sqft: textOf(facts.sqft),
    stories: textOf(traits.stories),
    lotSqft: textOf(facts.lotSqft),
    yearBuilt: textOf(facts.yearBuilt),
    daysOnMarket: textOf(facts.daysOnMarket),
    propertyType: facts.propertyType ?? "",
    status: facts.status ?? "",
    garage: facts.garage == null ? "" : String(facts.garage),
    hvac: traits.hvac ?? "",
    foundation: traits.foundation ?? "",
    garageStalls: textOf(traits.garageStalls),
    neighbors: traits.neighbors ?? "",
    hoaPresence: traits.hoa ?? "",
    subdivision: traits.subdivision == null ? "" : String(traits.subdivision),
    jurisdiction: traits.jurisdiction ?? "",
    carpet: traits.carpet ?? "",
    road: traits.road ?? "",
    outbuilding: traits.outbuilding == null ? "" : String(traits.outbuilding),
    fenced: traits.fenced == null ? "" : String(traits.fenced),
    finishedBasement: traits.finishedBasement == null ? "" : String(traits.finishedBasement),
    appliances: traits.appliances == null ? "" : String(traits.appliances),
  };
}

function readCurrent(form: HTMLFormElement): FactDefaults {
  const data = new FormData(form);
  const values: FactDefaults = {};
  for (const name of fieldNames) values[name] = String(data.get(name) ?? "");
  return values;
}

function mergeDefaults(current: FactDefaults, incoming: FactDefaults): FactDefaults {
  const next: FactDefaults = { ...incoming };
  for (const name of fieldNames) {
    const typed = (current[name] ?? "").trim();
    if (typed) next[name] = current[name];
  }
  return next;
}

export function ImportForm({
  searchId,
  error,
  field,
}: {
  searchId: string;
  error?: string;
  field?: string;
}) {
  const [defaults, setDefaults] = useState<FactDefaults | undefined>(undefined);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  // The listing image from the last read. Editing the link drops it, so it never lands on another home.
  const [imageUrl, setImageUrl] = useState("");

  return (
    <>
      <ListingUrlField onUrlInput={() => setImageUrl("")} />
      <input type="hidden" name="imageUrl" value={imageUrl} />
      <button
        type="button"
        className="min-h-11 min-w-11"
        style={{ minHeight: 44, minWidth: 44 }}
        onClick={async (event) => {
          const form = event.currentTarget.form;
          if (!form) return;
          const url = String(new FormData(form).get("url") ?? "");
          setNotice("Reading the listing…");
          setImageUrl("");
          const result = await previewListingAction(searchId, url);
          if (!result.ok) {
            setNotice(result.code);
            return;
          }
          if (!result.fetched) {
            setNotice(result.message);
            return;
          }
          if (String(new FormData(form).get("url") ?? "") === url) setImageUrl(result.imageUrl ?? "");
          setDefaults(mergeDefaults(readCurrent(form), extractedDefaults(result.facts, result.traits)));
          setRevision((value) => value + 1);
          const lines: string[] = [];
          if (result.notice) lines.push(result.notice.replace(/\.$/, ""));
          if (result.uncertain.length > 0) lines.push(`Check: ${result.uncertain.join(", ")}`);
          if (result.missing.length > 0) lines.push(`Missing: ${result.missing.join(", ")}`);
          setNotice(lines.join(". ") || "Filled from the listing. Add home when the facts look right.");
        }}
      >
        Read this listing
      </button>
      <p aria-live="polite">{notice}</p>
      <FactFields key={revision} defaults={defaults} error={error} field={field} />
    </>
  );
}
