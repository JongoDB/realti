import { acreSqft, type TraitFacts } from "../brief/model";

export type ExtractedFacts = {
  addressLine?: string;
  city?: string;
  state?: string;
  zip?: string;
  priceCents?: number;
  beds?: number;
  baths?: number;
  sqft?: number;
  lotSqft?: number;
  yearBuilt?: number;
  propertyType?: string;
  hoaMonthlyCents?: number;
  garage?: boolean;
};

export type ListingExtract = {
  facts: ExtractedFacts;
  traits: TraitFacts;
  uncertain: string[];
  missing: string[];
};

const states = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

function decode(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function meta(html: string, attr: "property" | "name", key: string) {
  const pattern = new RegExp(`<meta\\b[^>]*${attr}=["']${key}["'][^>]*>`, "i");
  const flipped = new RegExp(`<meta\\b[^>]*content=["'][^"']*["'][^>]*${attr}=["']${key}["'][^>]*>`, "i");
  const tag = html.match(pattern)?.[0] ?? html.match(flipped)?.[0];
  if (!tag) return null;
  const content = tag.match(/content=["']([^"']*)["']/i)?.[1];
  if (!content) return null;
  const text = decode(content);
  return text || null;
}

function typeNames(node: Record<string, unknown>) {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.split(/[#/]/).pop() ?? item);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function moneyToCents(value: unknown): number | null {
  let numeric: number | null = null;
  if (typeof value === "number") numeric = value;
  else if (typeof value === "string") {
    const cleaned = value.replace(/[$,\s]/g, "");
    if (cleaned) numeric = Number(cleaned);
  } else {
    const record = asRecord(value);
    if (record) numeric = moneyToCents(record.price ?? record.value);
  }
  if (numeric == null || !Number.isFinite(numeric) || numeric <= 0) return null;
  if (numeric < 100_000_000) return Math.round(numeric * 100);
  return Math.round(numeric);
}

function quantitative(value: unknown): { amount: number; unit: string } | null {
  if (typeof value === "number" && Number.isFinite(value)) return { amount: value, unit: "" };
  if (typeof value === "string") {
    const amount = Number(value.replace(/,/g, ""));
    if (!Number.isFinite(amount)) return null;
    return { amount, unit: "" };
  }
  const record = asRecord(value);
  if (!record) return null;
  const amount = typeof record.value === "number" ? record.value : Number(String(record.value ?? "").replace(/,/g, ""));
  if (!Number.isFinite(amount)) return null;
  const unit = String(record.unitCode ?? record.unitText ?? "").toLowerCase();
  return { amount, unit };
}

function areaSqft(value: unknown, lot: boolean): number | null {
  const measured = quantitative(value);
  if (!measured || measured.amount <= 0) return null;
  const unit = measured.unit;
  const acres = unit.includes("acre");
  if (acres || (lot && !unit && measured.amount < 100)) return Math.round(measured.amount * acreSqft);
  const sqft = Math.round(measured.amount);
  if (sqft < 1 || sqft > 1_000_000) return null;
  return sqft;
}

type Draft = {
  facts: ExtractedFacts;
  traits: TraitFacts;
  descriptions: string[];
};

function fillAddress(draft: Draft, node: Record<string, unknown>) {
  const street = typeof node.streetAddress === "string" ? node.streetAddress.trim() : "";
  const city = typeof node.addressLocality === "string" ? node.addressLocality.trim() : "";
  const state = typeof node.addressRegion === "string" ? node.addressRegion.trim().toUpperCase() : "";
  const zip = typeof node.postalCode === "string" ? node.postalCode.trim() : "";
  if (street && !draft.facts.addressLine) draft.facts.addressLine = street.slice(0, 200);
  if (city && !draft.facts.city) draft.facts.city = city.slice(0, 80);
  if (state && states.has(state) && !draft.facts.state) draft.facts.state = state;
  if (zip && /^\d{5}(?:-\d{4})?$/.test(zip) && !draft.facts.zip) draft.facts.zip = zip;
}

function absorb(draft: Draft, node: Record<string, unknown>) {
  const address = asRecord(node.address);
  if (address) fillAddress(draft, address);
  const types = typeNames(node);
  if (!draft.facts.propertyType && types.includes("SingleFamilyResidence")) draft.facts.propertyType = "single_family";
  if (!draft.facts.propertyType && types.includes("House")) draft.facts.propertyType = "single_family";
  const price = moneyToCents(node.price ?? asRecord(node.priceSpecification)?.price);
  if (price != null && draft.facts.priceCents == null) draft.facts.priceCents = price;
  const offers = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
  for (const offer of offers) {
    const record = asRecord(offer);
    if (!record || draft.facts.priceCents != null) continue;
    const offerPrice = moneyToCents(record.price ?? asRecord(record.priceSpecification)?.price);
    if (offerPrice != null) draft.facts.priceCents = offerPrice;
  }
  const sqft = areaSqft(node.floorSize, false);
  if (sqft != null && draft.facts.sqft == null) draft.facts.sqft = sqft;
  const lot = areaSqft(node.lotSize, true);
  if (lot != null && draft.facts.lotSqft == null) draft.facts.lotSqft = lot;
  const beds = typeof node.numberOfBedrooms === "number" ? node.numberOfBedrooms : null;
  if (beds != null && draft.facts.beds == null) draft.facts.beds = beds;
  const baths =
    typeof node.numberOfBathroomsTotal === "number"
      ? node.numberOfBathroomsTotal
      : typeof node.numberOfBathrooms === "number"
        ? node.numberOfBathrooms
        : null;
  if (baths != null && draft.facts.baths == null) draft.facts.baths = baths;
  const year = typeof node.yearBuilt === "number" ? node.yearBuilt : Number(node.yearBuilt);
  if (Number.isInteger(year) && year >= 1700 && year <= 2100 && draft.facts.yearBuilt == null) {
    draft.facts.yearBuilt = year;
  }
  if (typeof node.description === "string" && node.description.trim()) draft.descriptions.push(node.description.trim());
}

function walk(value: unknown, draft: Draft, seen: Set<unknown>) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) walk(item, draft, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  if (record["@graph"]) walk(record["@graph"], draft, seen);
  if ("@type" in record) absorb(draft, record);
}

function setTrait<K extends keyof TraitFacts>(traits: TraitFacts, key: K, value: TraitFacts[K]) {
  if (traits[key] == null) traits[key] = value;
}

function infer(text: string, draft: Draft, uncertain: Set<string>) {
  const facts = draft.facts;
  const traits = draft.traits;
  const note = (label: string) => uncertain.add(label);

  if (facts.propertyType == null && /manufactured|mobile home|\btrailer\b/i.test(text)) {
    facts.propertyType = "manufactured";
    note("Property type");
  }
  if (facts.beds == null) {
    const beds = text.match(/(\d+)\s*(?:bedrooms?|beds?|bd)\b/i)?.[1];
    if (beds) {
      facts.beds = Number(beds);
      note("Beds");
    }
  }
  if (facts.baths == null) {
    const baths = text.match(/(\d+(?:\.\d+)?)\s*(?:bathrooms?|baths?|ba)\b/i)?.[1];
    if (baths) {
      facts.baths = Number(baths);
      note("Baths");
    }
  }
  if (facts.sqft == null) {
    const sqft = text.match(/(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(?:sq\.?\s*ft|sqft|square feet)/i)?.[1];
    if (sqft) {
      facts.sqft = Number(sqft.replace(/,/g, ""));
      note("Living area");
    }
  }
  if (facts.lotSqft == null) {
    const acres = text.match(/(\d+(?:\.\d+)?)\s*\+?\s*acres?\b/i)?.[1];
    if (acres) {
      facts.lotSqft = Math.round(Number(acres) * acreSqft);
      note("Lot");
    }
  }
  if (facts.priceCents == null) {
    const price = text.match(/(?:listed at|asking|price)\s*\$\s*([\d,]+)/i)?.[1];
    if (price) {
      const cents = moneyToCents(price);
      if (cents != null) {
        facts.priceCents = cents;
        note("Price");
      }
    }
  }
  if (facts.yearBuilt == null) {
    const year = text.match(/\b(?:built in|year built)\s*(1[7-9]\d{2}|20\d{2})\b/i)?.[1];
    if (year) {
      facts.yearBuilt = Number(year);
      note("Year built");
    }
  }
  if (traits.hvac == null && /forced air|central air|central heat/i.test(text)) {
    traits.hvac = "forced_air";
    note("Heat and cool");
  }
  if (traits.foundation == null) {
    if (/basement/i.test(text)) {
      traits.foundation = "basement";
      note("Foundation");
    } else if (/crawl\s*space/i.test(text)) {
      traits.foundation = "crawl";
      note("Foundation");
    } else if (/slab foundation|\bon a slab\b/i.test(text)) {
      traits.foundation = "slab";
      note("Foundation");
    }
  }
  if (/no garage/i.test(text)) {
    if (facts.garage == null) {
      facts.garage = false;
      note("Garage");
    }
    setTrait(traits, "garageStalls", 0);
    note("Garage");
  } else {
    const stalls = text.match(/(\d+)\s*-?\s*car garage/i)?.[1];
    if (stalls) {
      setTrait(traits, "garageStalls", Number(stalls));
      if (facts.garage == null) facts.garage = true;
      note("Garage");
    }
  }
  if (traits.hoa == null) {
    if (/no hoa|no h\.o\.a/i.test(text)) {
      traits.hoa = "none";
      note("HOA");
    } else {
      const fee = text.match(/hoa(?:\s+fee)?\s*(?:of|:)?\s*\$\s*([\d,]+)/i)?.[1];
      if (fee) {
        traits.hoa = "yes";
        const cents = moneyToCents(fee);
        if (cents != null && facts.hoaMonthlyCents == null) facts.hoaMonthlyCents = cents;
        note("HOA");
      }
    }
  }
  if (traits.subdivision == null) {
    if (/no subdivision|not in a subdivision/i.test(text)) {
      traits.subdivision = false;
      note("Subdivision");
    } else if (/in a subdivision/i.test(text)) {
      traits.subdivision = true;
      note("Subdivision");
    }
  }
  if (traits.jurisdiction == null) {
    if (/outside city limits|unincorporated/i.test(text)) {
      traits.jurisdiction = "outside_city";
      note("City");
    } else if (/inside city limits/i.test(text)) {
      traits.jurisdiction = "inside_city";
      note("City");
    }
  }
  if (traits.carpet == null) {
    if (/wall-to-wall|wall to wall/i.test(text)) {
      traits.carpet = "extensive";
      note("Carpet");
    } else if (/some carpet|minimal carpet/i.test(text)) {
      traits.carpet = "minimal";
      note("Carpet");
    } else if (/no carpet/i.test(text) || (/hardwood/i.test(text) && !/carpet/i.test(text))) {
      traits.carpet = "none";
      note("Carpet");
    }
  }
  if (traits.road == null) {
    if (/highway|busy|populated traffic|high traffic/i.test(text)) {
      traits.road = "highway";
      note("Road");
    } else if (/moderate traffic/i.test(text)) {
      traits.road = "moderate";
      note("Road");
    } else if (/quiet|dead-end|dead end|cul-de-sac|cul de sac/i.test(text)) {
      traits.road = "quiet";
      note("Road");
    }
  }
  if (traits.neighbors == null) {
    if (/no neighbors|secluded/i.test(text)) {
      traits.neighbors = "none";
      note("Neighbors");
    } else if (/minimal neighbors|few neighbors/i.test(text)) {
      traits.neighbors = "minimal";
      note("Neighbors");
    } else if (/close neighbors/i.test(text)) {
      traits.neighbors = "close";
      note("Neighbors");
    }
  }
  if (traits.outbuilding == null && /\b(barn|workshop|shop|shed|outbuilding)s?\b/i.test(text)) {
    traits.outbuilding = true;
    note("Outbuilding");
  }
  if (traits.fenced == null && /\bfenced\b/i.test(text)) {
    traits.fenced = true;
    note("Fenced yard");
  }
  if (traits.finishedBasement == null && /finished basement/i.test(text)) {
    traits.finishedBasement = true;
    note("Finished basement");
  }
  if (traits.appliances == null && /appliances included/i.test(text)) {
    traits.appliances = true;
    note("Appliances");
  }
}

function addressFromTitle(title: string, draft: Draft) {
  const head = title.split("|")[0]?.trim() ?? "";
  const match = head.match(/^(.+?),\s*([^,]+),\s*([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/);
  if (!match) return;
  fillAddress(draft, {
    streetAddress: match[1],
    addressLocality: match[2],
    addressRegion: match[3],
    postalCode: match[4] ?? "",
  });
}

export function extractListing(html: string): ListingExtract {
  const draft: Draft = { facts: {}, traits: {}, descriptions: [] };
  const seen = new Set<unknown>();
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    try {
      walk(JSON.parse(script[1] ?? ""), draft, seen);
    } catch {
      // A broken script does not block the rest of the page.
    }
  }
  const before = JSON.stringify({ facts: draft.facts, traits: draft.traits });
  const ogDescription = meta(html, "property", "og:description");
  const metaDescription = meta(html, "name", "description");
  const description = [...draft.descriptions, ogDescription, metaDescription].filter((item): item is string => Boolean(item)).join("\n");
  const uncertain = new Set<string>();
  if (description) infer(description, draft, uncertain);
  if (!draft.facts.addressLine) {
    const title = meta(html, "property", "og:title");
    if (title) addressFromTitle(title, draft);
  }
  const after = JSON.stringify({ facts: draft.facts, traits: draft.traits });
  if (before === after) uncertain.clear();
  const missing: string[] = [];
  if (!draft.facts.addressLine) missing.push("Address");
  if (draft.facts.priceCents == null) missing.push("Price");
  if (draft.facts.beds == null) missing.push("Beds");
  if (draft.facts.baths == null) missing.push("Baths");
  if (draft.facts.sqft == null) missing.push("Living area");
  if (draft.facts.lotSqft == null) missing.push("Lot");
  return {
    facts: draft.facts,
    traits: draft.traits,
    uncertain: [...uncertain],
    missing,
  };
}
