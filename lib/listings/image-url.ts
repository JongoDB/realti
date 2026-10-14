import type { Source } from "./parse-url";

const maxLength = 2000;

// The one photo host each listing site serves its listing images from. The image is hotlinked
// from here, never re-hosted. Other subdomains and the listing site itself are refused.
const imageHosts: Record<Exclude<Source, "other">, string> = {
  zillow: "photos.zillowstatic.com",
  redfin: "ssl.cdn-redfin.com",
  realtor: "ap.rdcpix.com",
};

// Printable ASCII with no space or backslash, so a lookalike or a parser quirk never reaches the parser.
const plainUrl = /^[\x21-\x5b\x5d-\x7e]+$/;

export function acceptListingImageUrl(raw: unknown, source: Source): string | null {
  if (typeof raw !== "string" || !Object.hasOwn(imageHosts, source)) return null;
  const host = imageHosts[source as keyof typeof imageHosts];
  const text = raw.trim();
  if (!text || text.length > maxLength || !plainUrl.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (url.hostname !== host) return null;
  const normalized = url.href;
  return normalized.length > maxLength ? null : normalized;
}

// The most listing photos a home keeps (docs/specs/listing-gallery.md). Observed listings carry 50.
export const maxListingPhotos = 100;

// A gallery from a read, a form, or a stored row: every URL through the same allowlist, refusals
// and repeats dropped, at most 100, in the order given. Anything but a list is no gallery (null),
// and so is a link that is not a listing site. So is a list with URLs of which none passes: that
// was no read of this home's photos, so it must never store as {} (a read with none) and take the
// home off Get listing photos. Only an empty list is a read with no photos.
export function acceptListingPhotoUrls(raw: unknown, source: Source): string[] | null {
  if (!Array.isArray(raw) || !Object.hasOwn(imageHosts, source)) return null;
  const kept = new Set<string>();
  for (const item of raw) {
    const accepted = acceptListingImageUrl(item, source);
    if (accepted) kept.add(accepted);
    if (kept.size === maxListingPhotos) break;
  }
  if (raw.length > 0 && kept.size === 0) return null;
  return [...kept];
}
