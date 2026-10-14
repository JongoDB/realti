import { acreSqft, type TraitFacts } from "../brief/model";
import { addressFromListingUrl, addressMatches, normalizeCity, parseStreetLine, type ListingSubject } from "./address-match";
import { acceptListingImageUrl, maxListingPhotos } from "./image-url";
import { parseListingUrl, type Source } from "./parse-url";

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
  taxAnnualCents?: number;
  daysOnMarket?: number;
  status?: string;
  garage?: boolean;
};

export type ListingExtract = {
  facts: ExtractedFacts;
  traits: TraitFacts;
  uncertain: string[];
  missing: string[];
  matched: boolean;
  imageUrl: string | null;
  // This home's listing photos in site order (docs/specs/listing-gallery.md § Capture). imageUrl is
  // always the first. Without a gallery of its own it is the single image, or empty with none.
  photoUrls: string[];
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

function blankExtract(): ListingExtract {
  return {
    facts: {},
    traits: {},
    uncertain: [],
    missing: ["Address", "Price", "Beds", "Baths", "Living area", "Lot"],
    matched: false,
    imageUrl: null,
    photoUrls: [],
  };
}

function finishDraft(draft: Draft, matched: boolean, imageUrl: string | null, gallery: string[]): ListingExtract {
  const before = JSON.stringify({ facts: draft.facts, traits: draft.traits });
  const uncertain = new Set<string>();
  const description = draft.descriptions.join("\n");
  if (description) infer(description, draft, uncertain);
  const after = JSON.stringify({ facts: draft.facts, traits: draft.traits });
  if (before === after) uncertain.clear();
  const missing: string[] = [];
  if (!draft.facts.addressLine) missing.push("Address");
  if (draft.facts.priceCents == null) missing.push("Price");
  if (draft.facts.beds == null) missing.push("Beds");
  if (draft.facts.baths == null) missing.push("Baths");
  if (draft.facts.sqft == null) missing.push("Living area");
  if (draft.facts.lotSqft == null) missing.push("Lot");
  const photoUrls = gallery.length > 0 ? gallery : imageUrl ? [imageUrl] : [];
  return {
    facts: draft.facts,
    traits: draft.traits,
    uncertain: [...uncertain],
    missing,
    matched,
    imageUrl: photoUrls[0] ?? null,
    photoUrls,
  };
}

function textField(record: Record<string, unknown> | null, key: string) {
  if (!record) return "";
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function addressParts(node: Record<string, unknown>) {
  const address = asRecord(node.address);
  if (address && typeof address.streetAddress === "string") {
    return { line: address.streetAddress, city: textField(address, "addressLocality") || textField(address, "city") };
  }
  if (address && typeof address.line === "string") {
    return { line: address.line, city: textField(address, "city") || textField(address, "addressLocality") };
  }
  const assembled = asRecord(node.streetAddress);
  if (assembled && typeof assembled.assembledAddress === "string") {
    return { line: assembled.assembledAddress, city: textField(node, "city") };
  }
  if (typeof node.streetAddress === "string") {
    const city = textField(node, "addressLocality") || textField(node, "city");
    if (city) return { line: node.streetAddress, city };
  }
  const location = asRecord(node.location);
  const located = asRecord(location?.address);
  if (located && typeof located.line === "string") {
    return { line: located.line, city: textField(located, "city") };
  }
  return null;
}

function sameStreet(line: string, subject: ListingSubject) {
  const parsed = parseStreetLine(line);
  return parsed != null && parsed.number === subject.number && parsed.street === subject.street;
}

function otherHome(value: unknown, subject: ListingSubject, seen: Set<unknown>): boolean {
  if (!value || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => otherHome(item, subject, seen));
  const record = value as Record<string, unknown>;
  const parts = addressParts(record);
  if (parts && parseStreetLine(parts.line)) {
    if (!sameStreet(parts.line, subject)) return true;
    if (parts.city && normalizeCity(parts.city) !== subject.city) return true;
  }
  return Object.values(record).some((child) => otherHome(child, subject, seen));
}

function streetIdentity(line: string) {
  const parsed = parseStreetLine(line);
  if (!parsed) return null;
  return `${parsed.number} ${parsed.street}`;
}

function differentHome(node: Record<string, unknown>, draft: Draft) {
  const parts = addressParts(node);
  if (!parts || !draft.facts.addressLine) return false;
  const child = streetIdentity(parts.line);
  const own = streetIdentity(draft.facts.addressLine);
  return child != null && own != null && child !== own;
}

function absorbTree(node: Record<string, unknown>, draft: Draft, seen: Set<unknown>) {
  if (seen.has(node)) return;
  seen.add(node);
  absorb(draft, node);
  for (const value of Object.values(node)) {
    if (!value || typeof value !== "object") continue;
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      const record = asRecord(item);
      if (!record || differentHome(record, draft)) continue;
      absorbTree(record, draft, seen);
    }
  }
}

function richness(draft: Draft) {
  const facts = draft.facts;
  return [facts.priceCents, facts.beds, facts.baths, facts.sqft, facts.lotSqft, facts.yearBuilt].filter(
    (value) => value != null,
  ).length;
}

type Frame = { value: unknown; parent: Frame | null };

function walkFrames(value: unknown, parent: Frame | null, visit: (frame: Frame) => void) {
  const frame: Frame = { value, parent };
  visit(frame);
  if (!value || typeof value !== "object") return;
  const children = Array.isArray(value) ? value : Object.values(value);
  for (const child of children) {
    if (child && typeof child === "object") walkFrames(child, frame, visit);
  }
}

function absorbRoot(root: unknown, draft: Draft) {
  const records = Array.isArray(root) ? root : [root];
  const seen = new Set<unknown>();
  for (const item of records) {
    const record = asRecord(item);
    if (record) absorbTree(record, draft, seen);
  }
}

function enclosingFrame(frame: Frame, subject: ListingSubject) {
  let current = frame;
  while (current.parent && !otherHome(current.parent.value, subject, new Set())) {
    current = current.parent;
  }
  return current;
}

function imageCandidates(value: unknown): unknown[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === "string") return [item];
      const record = asRecord(item);
      return record ? [record.url, record.contentUrl] : [];
    });
  }
  const record = asRecord(value);
  return record ? [record.url, record.contentUrl] : [];
}

// The matching residence's own image first, then each enclosing record up to its listing.
function residenceImages(frame: Frame, top: Frame) {
  const found: unknown[] = [];
  let current: Frame | null = frame;
  while (current) {
    const record = asRecord(current.value);
    if (record && "image" in record) found.push(...imageCandidates(record.image));
    if (current === top) break;
    current = current.parent;
  }
  return found;
}

function canonicalHref(html: string) {
  const tag = html.match(/<link\b[^>]*\brel=["']canonical["'][^>]*>/i)?.[0];
  const href = tag?.match(/\bhref=["']([^"']*)["']/i)?.[1];
  if (!href) return null;
  return decode(href) || null;
}

// og:image and twitter:image describe the whole page, which may be another home that lists this
// one as similar or nearby. They count only when og:url, or else the canonical link, is this home.
function pageNamesSubject(html: string, pageUrl: string, subject: ListingSubject, source: Source) {
  const named = meta(html, "property", "og:url") ?? meta(html, "name", "og:url") ?? canonicalHref(html);
  if (!named) return false;
  let absolute: string;
  try {
    absolute = new URL(named, pageUrl).href;
  } catch {
    return false;
  }
  const parsed = parseListingUrl(absolute);
  if (!parsed.ok || parsed.source !== source) return false;
  const address = addressFromListingUrl(absolute);
  return (
    address != null &&
    address.number === subject.number &&
    address.street === subject.street &&
    address.city === subject.city
  );
}

function pickImage(html: string, residence: unknown[], source: Source, pageIsSubject: boolean) {
  const candidates = [
    ...residence,
    ...(pageIsSubject
      ? [
          meta(html, "property", "og:image") ?? meta(html, "name", "og:image"),
          meta(html, "name", "twitter:image") ?? meta(html, "property", "twitter:image"),
        ]
      : []),
  ];
  for (const candidate of candidates) {
    const accepted = acceptListingImageUrl(candidate, source);
    if (accepted) return accepted;
  }
  return null;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value.replace(/,/g, ""));
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

function propertyTypeFrom(value: unknown) {
  if (typeof value === "number") return null;
  const text = String(value ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!text) return null;
  if (/single family/.test(text)) return "single_family";
  if (/townhouse|town house/.test(text)) return "townhouse";
  if (/condo/.test(text)) return "condo";
  if (/multi family|duplex|triplex|quadplex/.test(text)) return "multi_family";
  if (/manufactured|mobile/.test(text)) return "manufactured";
  if (/\bland\b|\blot\b/.test(text)) return "land";
  return null;
}

function statusFrom(value: unknown) {
  if (typeof value !== "string") return null;
  const text = value.toLowerCase().replace(/[_-]+/g, " ");
  if (/pending/.test(text)) return "pending";
  if (/contingent/.test(text)) return "contingent";
  if (/sold/.test(text)) return "sold";
  if (/off market/.test(text)) return "off_market";
  if (/for sale|\bactive\b/.test(text)) return "active";
  return null;
}

function areaFromUnknown(value: unknown, lot: boolean) {
  if (typeof value === "string") {
    const acres = value.match(/(\d+(?:\.\d+)?)\s*acres?\b/i)?.[1];
    if (acres) return Math.round(Number(acres) * acreSqft);
  }
  return areaSqft(value, lot);
}

function setNumber<K extends "beds" | "baths" | "sqft" | "lotSqft" | "yearBuilt" | "priceCents" | "hoaMonthlyCents" | "taxAnnualCents" | "daysOnMarket">(
  draft: Draft,
  key: K,
  value: number | null,
) {
  if (value == null || draft.facts[key] != null) return;
  draft.facts[key] = value;
}

function regionAndZip(node: Record<string, unknown>) {
  const address = asRecord(node.address) ?? asRecord(asRecord(node.location)?.address);
  const state = (
    textField(address, "addressRegion") ||
    textField(address, "state") ||
    textField(address, "state_code") ||
    textField(node, "state") ||
    textField(node, "state_code")
  ).toUpperCase();
  const zip =
    textField(address, "postalCode") ||
    textField(address, "postal_code") ||
    textField(address, "zipcode") ||
    textField(address, "zip") ||
    textField(node, "zipcode") ||
    textField(node, "zip") ||
    textField(node, "postalCode");
  return { state, zip };
}

function absorbEmbedded(node: Record<string, unknown>, draft: Draft) {
  const parts = addressParts(node);
  const region = regionAndZip(node);
  if (parts) {
    fillAddress(draft, {
      streetAddress: parts.line,
      addressLocality: parts.city,
      addressRegion: region.state,
      postalCode: region.zip,
    });
  }
  const description = asRecord(node.description);
  const reso = asRecord(node.resoFacts);
  const priceInfo = asRecord(node.priceInfo) ?? asRecord(node.latestPriceInfo);
  const sqFt = asRecord(node.sqFt);
  setNumber(draft, "priceCents", moneyToCents(node.price ?? node.list_price ?? node.listPrice ?? priceInfo?.amount));
  const beds = finiteNumber(node.bedrooms ?? node.beds ?? description?.beds ?? reso?.bedrooms);
  if (beds != null && beds > 0) setNumber(draft, "beds", beds);
  const baths = finiteNumber(
    node.bathrooms ?? node.baths ?? description?.baths ?? description?.baths_consolidated ?? reso?.bathrooms,
  );
  if (baths != null && baths > 0) setNumber(draft, "baths", baths);
  setNumber(
    draft,
    "sqft",
    areaFromUnknown(node.livingArea ?? node.sqft ?? node.livingAreaValue ?? sqFt?.value ?? description?.sqft ?? reso?.livingArea, false),
  );
  setNumber(
    draft,
    "lotSqft",
    areaFromUnknown(node.lotSize ?? node.lot_sqft ?? node.lotAreaValue ?? description?.lot_sqft ?? reso?.lotSize, true),
  );
  const year = finiteNumber(node.yearBuilt ?? description?.year_built ?? reso?.yearBuilt);
  if (year != null && Number.isInteger(year) && year >= 1700 && year <= 2100) setNumber(draft, "yearBuilt", year);
  if (!draft.facts.propertyType) {
    const propertyType = propertyTypeFrom(node.homeType ?? (typeof node.propertyType === "string" ? node.propertyType : null) ?? description?.type ?? reso?.homeType);
    if (propertyType) draft.facts.propertyType = propertyType;
  }
  if (!draft.facts.status) {
    const statusRecord = asRecord(node.status);
    const status = statusFrom(
      typeof node.homeStatus === "string"
        ? node.homeStatus
        : typeof statusRecord?.longerDefinitionToken === "string"
          ? statusRecord.longerDefinitionToken
          : typeof statusRecord?.displayValue === "string"
            ? statusRecord.displayValue
            : typeof node.status === "string"
              ? node.status
              : null,
    );
    if (status) draft.facts.status = status;
  }
  setNumber(draft, "hoaMonthlyCents", moneyToCents(node.monthlyHoaFee ?? node.hoaFee ?? description?.hoa_fee));
  setNumber(draft, "taxAnnualCents", moneyToCents(reso?.taxAnnualAmount ?? node.taxAnnualAmount));
  const days = finiteNumber(node.cumulativeDaysOnMarket ?? node.daysOnMarket);
  if (days != null && days >= 0 && days <= 20000 && Number.isInteger(days)) setNumber(draft, "daysOnMarket", days);
  if (typeof node.description === "string" && node.description.trim()) draft.descriptions.push(node.description.trim());
  else if (typeof description?.text === "string" && description.text.trim()) draft.descriptions.push(description.text.trim());
  const hasGarage = node.hasGarage ?? reso?.hasGarage;
  if (hasGarage === false && draft.facts.garage == null) draft.facts.garage = false;
  if (hasGarage === true && draft.facts.garage == null) draft.facts.garage = true;
  const stalls = finiteNumber(reso?.garageParkingCapacity ?? node.garageParkingCapacity);
  if (stalls != null && stalls >= 0 && stalls <= 20 && Number.isInteger(stalls) && draft.traits.garageStalls == null) {
    draft.traits.garageStalls = stalls;
    if (draft.facts.garage == null) draft.facts.garage = stalls > 0;
  }
}

function parseLoose(value: string): unknown | null {
  const trimmed = value.trim();
  const body = trimmed.startsWith("{}&&") ? trimmed.slice(4) : trimmed;
  if (body.length < 2 || body.length > 1_500_000) return null;
  if (!body.startsWith("{") && !body.startsWith("[")) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function parseObjectAt(source: string, start: number): unknown | null {
  if (source[start] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return parseLoose(source.slice(start, index + 1));
    }
  }
  return null;
}

function embeddedRoots(html: string) {
  const roots: unknown[] = [];
  const scripts = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    const attrs = script[1] ?? "";
    const body = script[2] ?? "";
    if (/type=["']application\/ld\+json["']/i.test(attrs)) continue;
    if (/type=["']application\/json["']/i.test(attrs) || /id=["']__NEXT_DATA__["']/i.test(attrs)) {
      const parsed = parseLoose(body);
      if (parsed) roots.push(parsed);
    }
    for (const marker of ["InitialContext = ", "__INITIAL_STATE__ = ", "__PRELOADED_STATE__ = "]) {
      const at = body.indexOf(marker);
      if (at < 0) continue;
      const parsed = parseObjectAt(body, body.indexOf("{", at));
      if (parsed) roots.push(parsed);
    }
  }
  return roots;
}

function visitEmbedded(value: unknown, subject: ListingSubject, draft: Draft, seen: Set<unknown>) {
  if (typeof value === "string") {
    const parsed = parseLoose(value);
    if (parsed) visitEmbedded(parsed, subject, draft, seen);
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) visitEmbedded(item, subject, draft, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  const parts = addressParts(record);
  if (parts && addressMatches(subject, parts.line, parts.city)) absorbEmbedded(record, draft);
  for (const child of Object.values(record)) visitEmbedded(child, subject, draft, seen);
}

function fillEmbedded(html: string, subject: ListingSubject, draft: Draft) {
  const seen = new Set<unknown>();
  for (const root of embeddedRoots(html)) visitEmbedded(root, subject, draft, seen);
}

// The listing's own photos (docs/specs/listing-gallery.md § Capture), taken only from the record the
// read matched to this home, so nearby and similar homes' photos stay out. Each site keeps them in
// its own shape; an empty list means the single image stands in.

function nextDataRoot(html: string): unknown {
  const script = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  return script ? parseLoose(script[1] ?? "") : null;
}

function pathIn(value: unknown, keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    const record = asRecord(current);
    if (!record) return null;
    current = record[key];
  }
  return current;
}

// In site order, one URL per photo (the first form seen), each on the site's photo host, at most 100.
function galleryOf(candidates: unknown[], source: Source, identity: (url: string) => string) {
  const byIdentity = new Map<string, string>();
  for (const candidate of candidates) {
    const accepted = acceptListingImageUrl(candidate, source);
    if (!accepted) continue;
    const key = identity(accepted);
    if (!byIdentity.has(key)) byIdentity.set(key, accepted);
    if (byIdentity.size === maxListingPhotos) break;
  }
  return [...byIdentity.values()];
}

// The widest jpeg at most 1536px wide, or the photo's own url when none is.
function zillowPhotoUrl(photo: Record<string, unknown>): unknown {
  const jpeg = asRecord(photo.mixedSources)?.jpeg;
  let best: { url: string; width: number } | null = null;
  for (const entry of Array.isArray(jpeg) ? jpeg : []) {
    const record = asRecord(entry);
    const width = record?.width;
    if (!record || typeof record.url !== "string" || typeof width !== "number" || !Number.isFinite(width)) continue;
    if (width <= 1536 && (!best || width > best.width)) best = { url: record.url, width };
  }
  return best ? best.url : photo.url;
}

// gdpClientCache (a JSON string) holds a record per query. This home's is the one with the link's
// zpid and its street and city, and its responsivePhotos are the gallery.
function zillowGallery(html: string, subject: ListingSubject, zpid: string | null) {
  if (!zpid) return [];
  const raw = pathIn(nextDataRoot(html), ["props", "pageProps", "componentProps", "gdpClientCache"]);
  const cache = asRecord(typeof raw === "string" ? parseLoose(raw) : raw);
  for (const entry of Object.values(cache ?? {})) {
    const property = asRecord(asRecord(entry)?.property);
    if (!property || !Array.isArray(property.responsivePhotos)) continue;
    if (typeof property.zpid !== "number" && typeof property.zpid !== "string") continue;
    if (String(property.zpid) !== zpid) continue;
    if (!addressMatches(subject, textField(property, "streetAddress"), textField(property, "city"))) continue;
    const urls = property.responsivePhotos.map((photo) => {
      const record = asRecord(photo);
      return record ? zillowPhotoUrl(record) : null;
    });
    return galleryOf(urls, "zillow", (url) => url.match(/\/fp\/([0-9a-f]{32})/i)?.[1]?.toLowerCase() ?? url);
  }
  return [];
}

const redfinBigphoto = /^\/photo\/([A-Za-z0-9]+)\/bigphoto\/([A-Za-z0-9]+)\/([A-Za-z0-9]+)_(\d+)(?:_\d+)?\.jpg$/;

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The cover names the listing's photo directory and MLS number. Every bigphoto in the page with both
// is this listing's, once per photo number, in number order. Another cover shape stands alone.
function redfinGallery(html: string, cover: string | null) {
  if (!cover) return [];
  const shape = new URL(cover).pathname.match(redfinBigphoto);
  if (!shape) return [cover];
  const [, dir, group, mls, number] = shape;
  const prefix = `https://ssl.cdn-redfin.com/photo/${dir}/bigphoto/${group}/${mls}_`;
  const pattern = new RegExp(`${escapeRegExp(prefix)}(\\d+)(?:_\\d+)?\\.jpg`, "g");
  const byNumber = new Map<string, string>([[number ?? "", cover]]);
  for (const match of html.replaceAll("\\/", "/").matchAll(pattern)) {
    const n = match[1] ?? "";
    if (byNumber.has(n)) continue;
    const accepted = acceptListingImageUrl(match[0], "redfin");
    if (accepted) byNumber.set(n, accepted);
  }
  return [...byNumber.entries()]
    .sort((left, right) => Number(left[0]) - Number(right[0]))
    .slice(0, maxListingPhotos)
    .map(([, url]) => url);
}

// propertyDetails names this home by property_id (the link's M<5>-<5> id without the dash), or by
// address when it has none. A listing photo's s.jpg thumbnail (l-m<digits>s.jpg) becomes the
// original, at most 1280x960; any other href is kept as it is.
const realtorThumbnail = /l-m\d+s\.jpg$/;

function realtorGallery(html: string, subject: ListingSubject, listingId: string | null) {
  const details = asRecord(pathIn(nextDataRoot(html), ["props", "pageProps", "initialReduxState", "propertyDetails"]));
  if (!details || !Array.isArray(details.photos)) return [];
  if (details.property_id != null) {
    const id = listingId?.match(/^M(\d{5})-(\d{5})$/);
    if (!id || String(details.property_id) !== `${id[1]}${id[2]}`) return [];
  } else {
    const parts = addressParts(details);
    if (!parts || !addressMatches(subject, parts.line, parts.city)) return [];
  }
  const hrefs = details.photos.map((photo) => {
    const href = asRecord(photo)?.href;
    return typeof href === "string" && realtorThumbnail.test(href) ? `${href.slice(0, -5)}rd-w1280_h960.jpg` : href;
  });
  return galleryOf(hrefs, "realtor", (url) => url.match(/^(.*?l-m\d+)/)?.[1] ?? url);
}

function siteGallery(html: string, subject: ListingSubject, source: Source, listingId: string | null, residence: unknown[]) {
  try {
    if (source === "zillow") return zillowGallery(html, subject, listingId);
    if (source === "redfin") return redfinGallery(html, pickImage(html, residence, source, false));
    if (source === "realtor") return realtorGallery(html, subject, listingId);
  } catch {
    // A page shaped in a way these rules don't expect never fails the read. The single image stands in.
  }
  return [];
}

function draftHasHome(draft: Draft) {
  return Boolean(draft.facts.addressLine || draft.facts.priceCents != null || draft.facts.sqft != null);
}

function extractMatched(html: string, subject: ListingSubject, pageUrl: string): ListingExtract {
  const parsed = parseListingUrl(pageUrl);
  const source: Source = parsed.ok ? parsed.source : "other";
  const listingId = parsed.ok ? parsed.sourceListingId : null;
  const image = (residence: unknown[]) =>
    pickImage(html, residence, source, pageNamesSubject(html, pageUrl, subject, source));
  const gallery = (residence: unknown[]) => siteGallery(html, subject, source, listingId, residence);
  let best: Draft | null = null;
  let bestScore = -1;
  let bestImages: unknown[] = [];
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    let data: unknown;
    try {
      data = JSON.parse(script[1] ?? "");
    } catch {
      continue;
    }
    const matches: Frame[] = [];
    walkFrames(data, null, (frame) => {
      const record = asRecord(frame.value);
      if (!record) return;
      const parts = addressParts(record);
      if (parts && addressMatches(subject, parts.line, parts.city)) matches.push(frame);
    });
    for (const frame of matches) {
      const draft: Draft = { facts: {}, traits: {}, descriptions: [] };
      const top = enclosingFrame(frame, subject);
      absorbRoot(top.value, draft);
      const score = richness(draft);
      if (!best || score > bestScore) {
        best = draft;
        bestScore = score;
        bestImages = residenceImages(frame, top);
      }
    }
  }
  if (!best) {
    const draft: Draft = { facts: {}, traits: {}, descriptions: [] };
    fillEmbedded(html, subject, draft);
    if (!draftHasHome(draft)) return blankExtract();
    return finishDraft(draft, true, image([]), gallery([]));
  }
  fillEmbedded(html, subject, best);
  return finishDraft(best, true, image(bestImages), gallery(bestImages));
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

export function extractListing(html: string, pageUrl?: string): ListingExtract {
  if (pageUrl) {
    const subject = addressFromListingUrl(pageUrl);
    if (!subject) return blankExtract();
    return extractMatched(html, subject, pageUrl);
  }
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
    matched: true,
    imageUrl: null,
    photoUrls: [],
  };
}
