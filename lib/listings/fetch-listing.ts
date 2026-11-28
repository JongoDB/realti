const sites = ["zillow.com", "redfin.com", "realtor.com"] as const;

export type FetchListingResult =
  | { ok: true; html: string; finalUrl: string }
  // site_off: the site's read switch is off (docs/specs/listing-feed.md § Pre-beta mitigations).
  | { ok: false; reason: "not_allowed" | "unavailable" | "blocked" | "site_off"; finalUrl?: string };

function bareHost(hostname: string) {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
}

export function listingSite(hostname: string) {
  const host = bareHost(hostname);
  if (!host || host.includes(":")) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  for (const site of sites) {
    if (host === site || host.endsWith(`.${site}`)) return site;
  }
  return null;
}

export function allowedListingUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (!listingSite(url.hostname)) return null;
  return url;
}
