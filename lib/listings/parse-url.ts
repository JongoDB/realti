export type Source = "zillow" | "redfin" | "realtor" | "other";

export type ParseResult =
  | {
      ok: true;
      source: Source;
      sourceListingId: string | null;
      canonicalUrl: string;
      displayHost: string;
    }
  | {
      ok: false;
      code: "invalid_url" | "https_required" | "host_not_allowed";
    };

const maxUrlLength = 2000;
const maxListingIdLength = 64;
const trackingNames = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "mc_eid",
  "mkt_tok",
  "igshid",
  "cmp",
]);

function isForbiddenHost(hostname: string) {
  // WHATWG keeps a trailing root dot, so localhost. would otherwise pass.
  const bare = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (bare === "localhost" || bare === "localhost.localdomain" || bare.endsWith(".local")) return true;
  if (bare.includes(":")) return true;
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(bare)) return false;
  return bare.split(".").every((part) => Number(part) <= 255);
}

function portalSource(host: string): Source {
  if (host === "zillow.com" || host.endsWith(".zillow.com")) return "zillow";
  if (host === "redfin.com" || host.endsWith(".redfin.com")) return "redfin";
  if (host === "realtor.com" || host.endsWith(".realtor.com")) return "realtor";
  return "other";
}

function listingId(source: Source, pathname: string, params: URLSearchParams) {
  let captured: string | null = null;
  if (source === "zillow") {
    captured = pathname.match(/(\d+)_zpid/i)?.[1] ?? null;
    if (!captured) {
      for (const [name, value] of params.entries()) {
        if (name.toLowerCase() === "zpid" && /^\d+$/.test(value)) {
          captured = value;
          break;
        }
      }
    }
  } else if (source === "redfin") {
    captured = pathname.match(/\/home\/(\d+)(?:\/|$)/)?.[1] ?? null;
  } else if (source === "realtor") {
    captured = pathname.match(/_(M[0-9A-Za-z-]{4,})\/?$/)?.[1] ?? null;
    if (!captured) {
      const segment = pathname.split("/").filter(Boolean).at(-1) ?? "";
      if (/^M[0-9A-Za-z-]{4,}$/.test(segment)) captured = segment;
    }
  }
  if (captured && captured.length > maxListingIdLength) return null;
  return captured;
}

function authority(host: string, port: string) {
  if (port && port !== "443") return `${host}:${port}`;
  return host;
}

function canonicalQuery(params: URLSearchParams) {
  const kept: [string, string][] = [];
  for (const [name, value] of params.entries()) {
    const lower = name.toLowerCase();
    if (/^utm_/i.test(name) || trackingNames.has(lower)) continue;
    kept.push([name, value]);
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  if (kept.length === 0) return "";
  const search = new URLSearchParams();
  for (const [name, value] of kept) search.append(name, value);
  return `?${search.toString()}`;
}

export function parseListingUrl(input: string): ParseResult {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > maxUrlLength) return { ok: false, code: "invalid_url" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, code: "invalid_url" };
  }
  if (url.protocol === "http:") return { ok: false, code: "https_required" };
  if (url.protocol !== "https:") return { ok: false, code: "invalid_url" };
  if (url.username || url.password) return { ok: false, code: "invalid_url" };
  if (isForbiddenHost(url.hostname)) return { ok: false, code: "host_not_allowed" };

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const source = portalSource(host);
  const sourceListingId = listingId(source, url.pathname, url.searchParams);
  const hostAuthority = authority(host, url.port);
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  const canonicalUrl = `https://${hostAuthority}${pathname}${canonicalQuery(url.searchParams)}`;
  const displayHost =
    source === "zillow"
      ? "zillow.com"
      : source === "redfin"
        ? "redfin.com"
        : source === "realtor"
          ? "realtor.com"
          : hostAuthority;
  return { ok: true, source, sourceListingId, canonicalUrl, displayHost };
}

export function displayHostFor(source: Source, canonicalUrl: string): string {
  if (source === "zillow") return "zillow.com";
  if (source === "redfin") return "redfin.com";
  if (source === "realtor") return "realtor.com";
  return new URL(canonicalUrl).host;
}

export function listingRecognition(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parsed = parseListingUrl(trimmed);
  if (!parsed.ok) return null;
  if (parsed.source === "other") return `Link only · ${parsed.displayHost}`;
  const name = parsed.source === "zillow" ? "Zillow" : parsed.source === "redfin" ? "Redfin" : "Realtor.com";
  if (!parsed.sourceListingId) return `${name} · listing id not recognized`;
  return `${name} · ${parsed.sourceListingId}`;
}
