import { addressFromListingUrl, postalFromListingUrl } from "./address-match";
import { extractListing, type ExtractedFacts, type ListingExtract } from "./extract";
import type { FetchListingResult } from "./fetch-listing";
import { parseListingUrl } from "./parse-url";
import { siteKeyForUrl, siteOffMessage } from "./site-controls";

const blockedMessage = "The listing site did not return the page.";
const linkAddressNotice = "The listing site did not return the page. The address is from the link.";
const otherHostMessage = "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com.";

export type ReadListingResult =
  | { ok: false; code: "invalid_url" | "https_required" | "host_not_allowed" }
  | { ok: true; fetched: false; message: string }
  // priceHidden: the page had a price, withheld because its site's display is off (RLT-82a-2c).
  | ({ ok: true; fetched: true; notice?: string; priceHidden?: boolean } & ListingExtract);

function urlToMatch(pasted: string, finalUrl: string | undefined) {
  if (addressFromListingUrl(pasted)) return pasted;
  if (finalUrl && addressFromListingUrl(finalUrl)) return finalUrl;
  return pasted;
}

function addressFromLink(url: string, notice = linkAddressNotice): ReadListingResult | null {
  const postal = postalFromListingUrl(url);
  if (!postal) return null;
  const facts: ExtractedFacts = { addressLine: postal.addressLine, city: postal.city };
  if (postal.state) facts.state = postal.state;
  if (postal.zip) facts.zip = postal.zip;
  return {
    ok: true,
    fetched: true,
    notice,
    facts,
    traits: {},
    uncertain: [],
    missing: ["Price", "Beds", "Baths", "Living area", "Lot"],
    matched: true,
    imageUrl: null,
    // No page was read, so there is no gallery to store (docs/specs/listing-gallery.md § Store).
    photoUrls: [],
  };
}

// Pure interpretation of an already-attempted page; network access belongs to read-for-member.
export function readListing(url: string, fetched: FetchListingResult): ReadListingResult {
  const parsed = parseListingUrl(url);
  if (!parsed.ok) return parsed;
  if (parsed.source === "other") return { ok: true, fetched: false, message: otherHostMessage };
  const trimmed = url.trim();
  if (!fetched.ok && fetched.reason === "site_off") {
    // Nothing from the page is used, even one read before the switch went off.
    const site = siteKeyForUrl(trimmed) ?? "zillow";
    return addressFromLink(trimmed, siteOffMessage(site, true)) ?? { ok: true, fetched: false, message: siteOffMessage(site, false) };
  }
  if (!fetched.ok) {
    const source = addressFromListingUrl(trimmed) ? trimmed : fetched.finalUrl;
    return (source ? addressFromLink(source) : null) ?? { ok: true, fetched: false, message: blockedMessage };
  }
  const extracted = extractListing(fetched.html, urlToMatch(trimmed, fetched.finalUrl));
  if (!extracted.matched) return { ok: true, fetched: false, message: blockedMessage };
  return { ok: true, fetched: true, ...extracted };
}
