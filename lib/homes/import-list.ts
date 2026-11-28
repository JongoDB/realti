import { getEnv } from "../env-runtime";
import { issueListingReceipt } from "./listing-receipt-core";
import { requireMember } from "../authz";
import { and, eq } from "drizzle-orm";
import type { TraitFacts } from "../brief/model";
import { listingLimitMessage } from "../copy/add";
import { getDb } from "../db/client";
import { homes } from "../db/schema";
import { listingSite } from "../listings/fetch-listing";
import { addressFromListingUrl, postalFromListingUrl } from "../listings/address-match";
import type { ExtractedFacts } from "../listings/extract";
import { parseListingUrl } from "../listings/parse-url";
import type { ReadListingResult } from "../listings/read-listing";
import { isListingLimitFailure, readForMember } from "../listings/read-for-member";
import type { ListingLimitFailure } from "../rate-limits";
import { normalizeHomeFacts, saveHome, type HomeFactsInput } from "./commands";

const linkCap = 40;
const readCap = 3;

export type ListImportCounts = {
  added: number;
  already: number;
  fromLink: number;
  unread: boolean;
  skipped: number;
};

export type ListImportResult =
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "validation" | "home_cap" }
  | ({ ok: true; copy: string; limit?: ListingLimitFailure } & ListImportCounts);

export function listAddedCopy(counts: ListImportCounts, limit?: ListingLimitFailure) {
  const parts = [
    `${counts.added} added`,
    `${counts.already} already saved`,
    `${counts.fromLink} from the link`,
  ];
  if (counts.unread) parts.push("The listing site did not return the page.");
  parts.push(`${counts.skipped} skipped`);
  const summary = `${parts.map((part) => part.replace(/\.$/, "")).join(". ")}.`;
  return limit ? `${summary} ${listingLimitMessage(limit)}` : summary;
}

function emptyCounts(skipped = 0, unread = false): ListImportCounts {
  return { added: 0, already: 0, fromLink: 0, unread, skipped };
}

export function pastedListingUrls(text: string) {
  const found = text.match(/https:\/\/[^\s<>"']+/gi) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  let skipped = 0;
  for (const raw of found) {
    const trimmed = raw.replace(/[),.;]+$/g, "");
    const parsed = parseListingUrl(trimmed);
    if (!parsed.ok) {
      skipped += 1;
      continue;
    }
    if (seen.has(parsed.canonicalUrl)) continue;
    seen.add(parsed.canonicalUrl);
    urls.push(trimmed);
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /https:\/\//i.test(trimmed)) continue;
    skipped += 1;
  }
  return { urls, skipped };
}

function isContainerUrl(url: string) {
  const parsed = parseListingUrl(url);
  if (!parsed.ok || parsed.source === "other" || parsed.sourceListingId) return false;
  return addressFromListingUrl(url) == null;
}

export function listingLinksFromHtml(html: string, pageUrl: string) {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return [];
  }
  const site = listingSite(page.hostname);
  if (!site) return [];
  const tags = html.match(/href\s*=\s*["'][^"']+["']/gi) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const tag of tags) {
    const raw = tag.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!raw) continue;
    let absolute: URL;
    try {
      absolute = new URL(raw, pageUrl);
    } catch {
      continue;
    }
    if (absolute.protocol !== "https:" || listingSite(absolute.hostname) !== site) continue;
    const href = absolute.toString();
    const parsed = parseListingUrl(href);
    if (!parsed.ok) continue;
    if (!parsed.sourceListingId && !addressFromListingUrl(href)) continue;
    if (seen.has(parsed.canonicalUrl)) continue;
    seen.add(parsed.canonicalUrl);
    urls.push(parsed.canonicalUrl);
    if (urls.length >= linkCap) break;
  }
  return urls;
}

function assignFact(facts: HomeFactsInput, key: keyof ExtractedFacts, value: ExtractedFacts[keyof ExtractedFacts]) {
  if (value == null || value === "") return;
  (facts as Record<string, unknown>)[key] = value;
}

function factsFromExtract(extracted: ExtractedFacts, traits: TraitFacts): HomeFactsInput {
  const facts: HomeFactsInput = {};
  for (const [key, value] of Object.entries(extracted) as [keyof ExtractedFacts, ExtractedFacts[keyof ExtractedFacts]][]) {
    assignFact(facts, key, value);
  }
  if (Object.keys(traits).length > 0) facts.traits = traits;
  return facts;
}

function factsFromPostal(url: string): HomeFactsInput | undefined {
  const postal = postalFromListingUrl(url);
  if (!postal) return undefined;
  const facts: HomeFactsInput = { addressLine: postal.addressLine, city: postal.city };
  if (postal.state) facts.state = postal.state;
  if (postal.zip) facts.zip = postal.zip;
  return facts;
}

function fromRead(read: ReadListingResult) {
  const none = { facts: undefined, imageUrl: null, photoUrls: undefined, fromLink: false, unread: true };
  if (!read.ok) return { ...none, skip: true };
  if (!read.fetched) return { ...none, skip: false };
  const unread = typeof read.notice === "string" && read.notice.includes("did not return the page");
  // Any notice means no page was used and the address came from the link: a refused page, or a
  // site whose read switch is off (docs/specs/listing-feed.md § Pre-beta mitigations).
  const linkOnly = typeof read.notice === "string";
  return {
    facts: factsFromExtract(read.facts, read.traits),
    imageUrl: read.imageUrl,
    // Such a home has no gallery, so it stays a Get listing photos candidate
    // (docs/specs/listing-gallery.md § Store).
    photoUrls: linkOnly ? undefined : read.photoUrls,
    fromLink: linkOnly,
    unread,
    skip: false,
  };
}

export async function importHomes(
  actorUserId: string | null,
  searchId: string,
  text: string,
  fetchImpl?: typeof fetch,
  onSaved?: (homeId: string) => void,
): Promise<ListImportResult> {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  const pasted = pastedListingUrls(text);
  if (pasted.urls.length === 0 || pasted.urls.length > linkCap) {
    return { ok: false, code: "validation" };
  }
  let urls = pasted.urls;
  const counts = emptyCounts(pasted.skipped);
  let limit: ListingLimitFailure | undefined;
  if (pasted.urls.length === 1 && isContainerUrl(pasted.urls[0] ?? "")) {
    const page = await readForMember(access, { kind: "container", url: pasted.urls[0] ?? "" }, fetchImpl);
    if (!page.ok) {
      if ("code" in page) return { ok: true, ...counts, limit: page, copy: listAddedCopy(counts, page) };
      const blocked = emptyCounts(pasted.skipped, true);
      return { ok: true, ...blocked, copy: listAddedCopy(blocked) };
    }
    urls = listingLinksFromHtml(page.html, page.finalUrl);
    if (urls.length === 0) return { ok: true, ...counts, copy: listAddedCopy(counts) };
  }
  let reads = 0;
  for (const url of urls) {
    const parsed = parseListingUrl(url);
    if (!parsed.ok) {
      counts.skipped += 1;
      continue;
    }
    // Reject known duplicates before reserving or fetching. saveHome still checks
    // inside its transaction to handle another importer winning this race.
    const identity = parsed.sourceListingId
      ? and(eq(homes.source, parsed.source), eq(homes.sourceListingId, parsed.sourceListingId))
      : eq(homes.canonicalUrl, parsed.canonicalUrl);
    const [existing] = await getDb().select({ id: homes.id }).from(homes)
      .where(and(eq(homes.searchId, searchId), identity)).limit(1);
    if (existing) {
      counts.already += 1;
      continue;
    }
    let facts: HomeFactsInput | undefined;
    let imageUrl: string | null = null;
    let photoUrls: string[] | undefined;
    let fromLink = false;
    if (parsed.source === "other") {
      facts = undefined;
    } else if (!limit && reads < readCap) {
      const read = await readForMember(access, { kind: "listing", url }, fetchImpl);
      if (isListingLimitFailure(read)) {
        limit = read;
        facts = factsFromPostal(url);
        fromLink = Boolean(facts);
      } else {
        reads += 1;
        const taken = fromRead(read);
        if (taken.skip) {
          counts.skipped += 1;
          counts.unread = true;
          continue;
        }
        facts = taken.facts;
        imageUrl = taken.imageUrl;
        photoUrls = taken.photoUrls;
        fromLink = taken.fromLink;
        if (taken.unread) counts.unread = true;
      }
    } else {
      facts = factsFromPostal(url);
      fromLink = Boolean(facts);
    }
    // saveHome checks the image and gallery against this link's site again before storing them.
    const normalized = normalizeHomeFacts(facts);
    const readReceipt = facts && normalized.ok ? issueListingReceipt({
      actorId: access.userId, searchId, canonicalUrl: parsed.canonicalUrl, facts: normalized.facts,
    }, getEnv().AUTH_SECRET) : undefined;
    const saved = await saveHome(actorUserId, searchId, { url, facts, imageUrl, photoUrls, readReceipt });
    if (!saved.ok && saved.code === "duplicate_home") {
      counts.already += 1;
      continue;
    }
    if (!saved.ok && saved.code === "home_cap") {
      if (counts.added === 0 && counts.already === 0) return { ok: false, code: "home_cap" };
      break;
    }
    if (!saved.ok) {
      counts.skipped += 1;
      continue;
    }
    onSaved?.(saved.homeId);
    counts.added += 1;
    if (fromLink) counts.fromLink += 1;
  }
  return { ok: true, ...counts, ...(limit ? { limit } : {}), copy: listAddedCopy(counts, limit) };
}
