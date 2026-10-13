import type { Source } from "./parse-url";

const maxLength = 2000;

// Each listing site and its own image CDN. The image is hotlinked from here, never re-hosted.
const imageHosts: Record<Exclude<Source, "other">, readonly string[]> = {
  zillow: ["zillow.com", "zillowstatic.com"],
  redfin: ["redfin.com", "cdn-redfin.com"],
  realtor: ["realtor.com", "rdcpix.com"],
};

function onDomain(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

export function acceptListingImageUrl(raw: unknown, source: Source): string | null {
  if (source === "other" || typeof raw !== "string") return null;
  const domains = imageHosts[source];
  if (!domains) return null;
  const text = raw.trim();
  if (!text || text.length > maxLength) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname;
  if (!domains.some((domain) => onDomain(host, domain))) return null;
  const normalized = url.href;
  return normalized.length > maxLength ? null : normalized;
}
