import type { MemberContext } from "../authz";
import { reserveListingRead, type ListingLimitFailure } from "../rate-limits";
import { allowedListingUrl, listingSite, type FetchListingResult } from "./fetch-listing";
import { parseListingUrl } from "./parse-url";
import { readListing, type ReadListingResult } from "./read-listing";
import { siteDisplayAllowed, siteKeyForUrl, siteReadAllowed } from "./site-controls";

export type MemberListingReadResult = ReadListingResult | ListingLimitFailure;
export type MemberContainerReadResult = FetchListingResult | ListingLimitFailure;

export function isListingLimitFailure(result: { ok: boolean; code?: string }): result is ListingLimitFailure {
  return !result.ok && (result.code === "listing_read_rate" || result.code === "limit_unavailable");
}

type AuthorizedMember = Pick<MemberContext, "userId">;
type ListingRequest = { kind: "listing"; url: string };
type ContainerRequest = { kind: "container"; url: string };

export function readForMember(member: AuthorizedMember, request: ListingRequest, fetchImpl?: typeof fetch, timeoutMs?: number): Promise<MemberListingReadResult>;
export function readForMember(member: AuthorizedMember, request: ContainerRequest, fetchImpl?: typeof fetch, timeoutMs?: number): Promise<MemberContainerReadResult>;
// Every real listing-page read enters here with authority established by its command.
// Invalid/ordinary links are pure outcomes; a reservation commits before any network I/O.
export async function readForMember(
  member: AuthorizedMember,
  request: ListingRequest | ContainerRequest,
  fetchImpl: typeof fetch = globalThis.fetch,
  timeoutMs = 8000,
): Promise<MemberListingReadResult | MemberContainerReadResult> {
  const parsed = parseListingUrl(request.url);
  if (!parsed.ok) return request.kind === "listing" ? parsed : { ok: false, reason: "not_allowed" };
  if (parsed.source === "other" || !allowedListingUrl(request.url.trim())) {
    return request.kind === "listing"
      ? readListing(request.url, { ok: false, reason: "not_allowed" })
      : { ok: false, reason: "not_allowed" };
  }
  // The site's switch is checked first: a policy denial makes no request and costs no read unit.
  const site = siteKeyForUrl(request.url);
  const siteOff = { ok: false as const, reason: "site_off" as const };
  if (!site || !await siteReadAllowed(site)) return request.kind === "container" ? siteOff : readListing(request.url, siteOff);
  const reservation = await reserveListingRead(member.userId);
  if (!reservation.ok) return reservation;
  const fetched = await fetchListingPage(request.url.trim(), fetchImpl, timeoutMs);
  // Checked again before the page is used, so a switch turned off mid-read discards it.
  const page = await siteReadAllowed(site) ? fetched : siteOff;
  if (request.kind === "container") return page;
  const read = readListing(request.url, page);
  // A site whose display is off contributes no photos, cover or listing facts to a preview or a
  // save; only the address, which identifies the home, comes through (RLT-82a-2, 82a-2b).
  if (read.ok && read.fetched && !await siteDisplayAllowed(site)) {
    const { addressLine, city, state, zip } = read.facts;
    const facts = Object.fromEntries(Object.entries({ addressLine, city, state, zip }).filter(([, value]) => value !== undefined));
    return { ...read, facts, traits: {}, uncertain: [], imageUrl: null, photoUrls: [], ...(read.facts.priceCents != null ? { priceHidden: true } : {}) };
  }
  return read;
}

const maxBytes = 1_500_000;
const maxRedirects = 3;
const identifiedUserAgent = "Realti/1.0 (listing read; +https://realti.jondevs.com)";

function blockedPage(html: string) {
  const sample = html.slice(0, 8000).toLowerCase();
  return /access denied|captcha|are you a robot|unusual traffic|pardon our interruption|verify you are a human/.test(sample);
}

// Release a response Realti will not read, so its connection does not wait on an unread body.
async function discard(response: Response) {
  try {
    await response.body?.cancel();
  } catch {
    // A body that is already closed or errored has nothing left to release.
  }
}

async function readBody(response: Response) {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    return null;
  }
  if (!response.body) {
    const text = await response.text();
    return text.length > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

async function fetchListingPage(
  input: string,
  fetchImpl: typeof fetch,
  timeoutMs = 8000,
): Promise<FetchListingResult> {
  const start = allowedListingUrl(input);
  if (!start) return { ok: false, reason: "not_allowed" };
  let page = start;
  const site = listingSite(page.hostname);
  let moved = false;
  // One deadline covers every redirect hop and the body, so the whole read stops at timeoutMs.
  const signal = AbortSignal.timeout(timeoutMs);
  const fail = (reason: "unavailable" | "blocked"): FetchListingResult =>
    moved ? { ok: false, reason, finalUrl: page.toString() } : { ok: false, reason };
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    let response: Response;
    try {
      response = await fetchImpl(page, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": identifiedUserAgent,
        },
      });
    } catch {
      return fail("unavailable");
    }
    if (response.status >= 300 && response.status < 400) {
      await discard(response);
      const location = response.headers.get("location");
      if (!location || redirect === maxRedirects) return fail("unavailable");
      let next: URL;
      try {
        next = new URL(location, page);
      } catch {
        return fail("unavailable");
      }
      if (next.protocol !== "https:" || next.username || next.password || listingSite(next.hostname) !== site) {
        return fail("unavailable");
      }
      page = next;
      moved = true;
      continue;
    }
    // A 403, 202, 429, other non-200, or block page ends the read. Realti does not ask again as a browser.
    if (response.status !== 200) {
      await discard(response);
      return fail("unavailable");
    }
    let html: string | null;
    try {
      html = await readBody(response);
    } catch {
      return fail("unavailable");
    }
    if (html == null) return fail("unavailable");
    if (blockedPage(html)) return fail("blocked");
    return { ok: true, html, finalUrl: page.toString() };
  }
  return fail("unavailable");
}
