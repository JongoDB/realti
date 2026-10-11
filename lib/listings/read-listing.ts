import { extractListing, type ListingExtract } from "./extract";
import { fetchListingPage } from "./fetch-listing";
import { parseListingUrl } from "./parse-url";

const blockedMessage = "The listing site did not return the page.";
const otherHostMessage = "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com.";

export type ReadListingResult =
  | { ok: false; code: "invalid_url" | "https_required" | "host_not_allowed" }
  | { ok: true; fetched: false; message: string }
  | ({ ok: true; fetched: true } & ListingExtract);

export async function readListing(url: string, fetchImpl?: typeof fetch): Promise<ReadListingResult> {
  const parsed = parseListingUrl(url);
  if (!parsed.ok) return parsed;
  if (parsed.source === "other") return { ok: true, fetched: false, message: otherHostMessage };
  const fetched = await fetchListingPage(url.trim(), fetchImpl);
  if (!fetched.ok) return { ok: true, fetched: false, message: blockedMessage };
  return { ok: true, fetched: true, ...extractListing(fetched.html) };
}
