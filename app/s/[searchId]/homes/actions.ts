"use server";

import { after } from "next/server";
import { scheduleHomeResolution, scheduleHomeResolutions } from "@/lib/jurisdictions/resolve-home";
import { censusFetch } from "./census-transport";
import { propertyFactsDeps } from "./property-facts-transport";
import { ensureHomeFacts } from "@/lib/property-facts/resolve-home";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import {
  carpetValues,
  foundationValues,
  hoaValues,
  hvacValues,
  jurisdictionValues,
  neighborValues,
  roadValues,
  type TraitFacts,
} from "@/lib/brief/model";
import { deleteHome, deleteHomes, normalizeHomeFacts, saveHome, updateHome, type HomeFactsInput } from "@/lib/homes/commands";
import { getEnv } from "@/lib/env";
import { issueListingReceipt } from "@/lib/homes/listing-receipt";
import { postalFromListingUrl } from "@/lib/listings/address-match";
import { parseListingUrl } from "@/lib/listings/parse-url";
import { importHomes } from "@/lib/homes/import-list";
import { homesMissingListingPhotos, listingPhotosPerRun, refreshListingPhotos } from "@/lib/homes/listing-photos";
import { isListingLimitFailure, readForMember } from "@/lib/listings/read-for-member";
import type { ListingLimitFailure } from "@/lib/rate-limits";
import { homeRemovalAfter } from "@/lib/photos/remove-home-files";
import { completePhoto, deletePhoto } from "@/lib/photos/complete";
import type { HomeFormState, ImportFormState } from "./form-state";

const searchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dollarsToCents(raw: string): number | null {
  const text = raw.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [wholeRaw, frac = ""] = text.replaceAll(",", "").split(".");
  const whole = Number(wholeRaw);
  const fraction = Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) return null;
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

function textOrNull(form: FormData, name: string) {
  const value = form.get(name);
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function readMoney(form: FormData, name: string): number | null | "invalid" {
  const value = form.get(name);
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const cents = dollarsToCents(text);
  return cents == null ? "invalid" : cents;
}

function readWhole(form: FormData, name: string): number | null | "invalid" {
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (!/^\d+$/.test(text)) return "invalid";
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : "invalid";
}

function readHalf(form: FormData, name: string): number | null | "invalid" {
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (!/^\d+(\.[05])?$/.test(text)) return "invalid";
  const value = Number(text);
  return Number.isFinite(value) ? value : "invalid";
}

function readEnum<T extends string>(form: FormData, name: string, allowed: readonly T[]): T | null | "invalid" {
  if (!form.has(name)) return null;
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (!allowed.includes(text as T)) return "invalid";
  return text as T;
}

function readFlag(form: FormData, name: string): boolean | null | "invalid" | "absent" {
  if (!form.has(name)) return "absent";
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (text !== "true" && text !== "false") return "invalid";
  return text === "true";
}

function readTraits(form: FormData): TraitFacts | undefined | "invalid" {
  const names = [
    "hvac",
    "foundation",
    "garageStalls",
    "neighbors",
    "hoaPresence",
    "subdivision",
    "jurisdiction",
    "carpet",
    "road",
    "outbuilding",
    "fenced",
    "finishedBasement",
    "appliances",
  ];
  if (!names.some((name) => form.has(name))) return undefined;
  const hvac = readEnum(form, "hvac", hvacValues);
  const foundation = readEnum(form, "foundation", foundationValues);
  const neighbors = readEnum(form, "neighbors", neighborValues);
  const hoa = readEnum(form, "hoaPresence", hoaValues);
  const jurisdiction = readEnum(form, "jurisdiction", jurisdictionValues);
  const carpet = readEnum(form, "carpet", carpetValues);
  const road = readEnum(form, "road", roadValues);
  const subdivision = readFlag(form, "subdivision");
  const outbuilding = readFlag(form, "outbuilding");
  const fenced = readFlag(form, "fenced");
  const finishedBasement = readFlag(form, "finishedBasement");
  const appliances = readFlag(form, "appliances");
  const garageStalls = form.has("garageStalls") ? readWhole(form, "garageStalls") : null;
  if (
    hvac === "invalid" ||
    foundation === "invalid" ||
    neighbors === "invalid" ||
    hoa === "invalid" ||
    jurisdiction === "invalid" ||
    carpet === "invalid" ||
    road === "invalid" ||
    subdivision === "invalid" ||
    outbuilding === "invalid" ||
    fenced === "invalid" ||
    finishedBasement === "invalid" ||
    appliances === "invalid" ||
    garageStalls === "invalid"
  ) {
    return "invalid";
  }
  const values = {
    hvac,
    foundation,
    garageStalls,
    neighbors,
    hoa,
    subdivision: subdivision === "absent" ? null : subdivision,
    jurisdiction,
    carpet,
    road,
    outbuilding: outbuilding === "absent" ? null : outbuilding,
    fenced: fenced === "absent" ? null : fenced,
    finishedBasement: finishedBasement === "absent" ? null : finishedBasement,
    appliances: appliances === "absent" ? null : appliances,
  };
  return Object.fromEntries(Object.entries(values).filter(([key]) => form.has(key === "hoa" ? "hoaPresence" : key))) as TraitFacts;
}

function readFacts(form: FormData): { ok: true; facts: HomeFactsInput } | { ok: false; field: string } {
  const facts: HomeFactsInput = {};
  const price = readMoney(form, "price");
  if (price === "invalid") return { ok: false, field: "price" };
  const hoa = readMoney(form, "hoa");
  if (hoa === "invalid") return { ok: false, field: "hoa" };
  const tax = readMoney(form, "tax");
  if (tax === "invalid") return { ok: false, field: "tax" };
  const beds = readWhole(form, "beds");
  if (beds === "invalid") return { ok: false, field: "beds" };
  const sqft = readWhole(form, "sqft");
  if (sqft === "invalid") return { ok: false, field: "sqft" };
  const lotSqft = readWhole(form, "lotSqft");
  if (lotSqft === "invalid") return { ok: false, field: "lotSqft" };
  const yearBuilt = readWhole(form, "yearBuilt");
  if (yearBuilt === "invalid") return { ok: false, field: "yearBuilt" };
  const daysOnMarket = readWhole(form, "daysOnMarket");
  if (daysOnMarket === "invalid") return { ok: false, field: "daysOnMarket" };
  const baths = readHalf(form, "baths");
  if (baths === "invalid") return { ok: false, field: "baths" };
  const parkingSpaces = readHalf(form, "parkingSpaces");
  if (parkingSpaces === "invalid") return { ok: false, field: "parkingSpaces" };
  const stories = readWhole(form, "stories");
  if (stories === "invalid" || (typeof stories === "number" && (stories < 1 || stories > 50))) {
    return { ok: false, field: "stories" };
  }
  const garageRaw = textOrNull(form, "garage");
  if (garageRaw != null && garageRaw !== "true" && garageRaw !== "false") {
    return { ok: false, field: "garage" };
  }
  if (form.has("addressLine")) facts.addressLine = textOrNull(form, "addressLine");
  if (form.has("city")) facts.city = textOrNull(form, "city");
  if (form.has("state")) facts.state = textOrNull(form, "state");
  if (form.has("zip")) facts.zip = textOrNull(form, "zip");
  if (form.has("price")) facts.priceCents = price;
  if (form.has("hoa")) facts.hoaMonthlyCents = hoa;
  if (form.has("tax")) facts.taxAnnualCents = tax;
  if (form.has("beds")) facts.beds = beds;
  if (form.has("baths")) facts.baths = baths;
  if (form.has("sqft")) facts.sqft = sqft;
  if (form.has("lotSqft")) facts.lotSqft = lotSqft;
  if (form.has("yearBuilt")) facts.yearBuilt = yearBuilt;
  if (form.has("daysOnMarket")) facts.daysOnMarket = daysOnMarket;
  if (form.has("parkingSpaces")) facts.parkingSpaces = parkingSpaces;
  if (form.has("propertyType")) facts.propertyType = textOrNull(form, "propertyType");
  if (form.has("status")) facts.status = textOrNull(form, "status");
  if (form.has("summary")) facts.summary = textOrNull(form, "summary");
  if (form.has("garage")) facts.garage = garageRaw == null ? null : garageRaw === "true";
  const traits = readTraits(form);
  if (traits === "invalid") return { ok: false, field: "traits" };
  if (traits) facts.traits = form.has("stories") ? { ...traits, stories } : traits;
  else if (form.has("stories")) facts.traits = { stories };
  return { ok: true, facts };
}

// The read's gallery, posted as a JSON list (docs/specs/listing-gallery.md § Store). Only a read of
// the listing page posts it; anything unreadable counts as no read. The command checks every URL.
function postedPhotoUrls(form: FormData): unknown {
  const raw = form.get("photoUrls");
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// A single signed token remains a plain string; multiple field proofs arrive as
// a JSON array. The verifier owns element/count validation and rejects malformed input.
function postedReceipt(form: FormData): unknown {
  const raw = form.get("readReceipt");
  if (typeof raw !== "string") return undefined;
  if (!raw.trimStart().startsWith("[")) return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function postedRevisions(form: FormData): unknown {
  const raw = form.get("revisedFields");
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // Malformed revision metadata must not grant listing ownership.
    return null;
  }
}

// The Playwright dev server runs with E2E=1, and then a listing read gets local test pages
// (e2e-listing-fetch.ts) instead of the network, so no spec reaches the listing sites.
async function listingFetch(): Promise<typeof fetch | undefined> {
  if (process.env.E2E !== "1") return undefined;
  const { e2eListingFetch } = await import("./e2e-listing-fetch");
  return e2eListingFetch as typeof fetch;
}

// A link the command refuses is a problem with the link field.
const linkCodes = new Set(["invalid_url", "https_required", "host_not_allowed"]);

export async function previewListingAction(searchId: string, url: string) {
  if (!searchIdPattern.test(searchId)) return { ok: false as const, code: "not_found" as const };
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) return access;
  const result = await readForMember(access, { kind: "listing", url }, await listingFetch());
  if (!result.ok) return result;
  const parsed = parseListingUrl(url);
  if (!parsed.ok || parsed.source === "other") return result;
  // A mismatched page supplies no facts. Only the accepted URL's postal address
  // may receive proof for the Add form's existing address-from-link fallback.
  const supplied = result.fetched
    ? result.matched ? { ...result.facts, traits: result.traits } : null
    : postalFromListingUrl(url);
  if (!supplied) return result;
  const normalized = normalizeHomeFacts(supplied);
  if (!normalized.ok) return result;
  const readReceipt = issueListingReceipt({
    actorId: session.user.id, searchId, canonicalUrl: parsed.canonicalUrl, facts: normalized.facts,
  }, getEnv().AUTH_SECRET);
  return { ...result, readReceipt };
}

export type ListingPhotosResult =
  | { ok: true; found: number; tried: number; limit?: ListingLimitFailure }
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" };

// The list's Get listing photos (docs/specs/listing-gallery.md § Backfill): reads up to 12 homes
// whose gallery was never read, one at a time, and stores only their photos. A page with none
// counts as tried, not found.
export async function fetchListingPhotosAction(searchId: string): Promise<ListingPhotosResult> {
  if (!searchIdPattern.test(searchId)) return { ok: false, code: "not_found" };
  const session = await getSession();
  if (!session) return { ok: false, code: "unauthenticated" };
  const access = await requireMember(session.user.id, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  const ids = await homesMissingListingPhotos(searchId, listingPhotosPerRun);
  const fetchImpl = await listingFetch();
  let found = 0;
  let tried = 0;
  let limit: ListingLimitFailure | undefined;
  for (const homeId of ids) {
    const result = await refreshListingPhotos(session.user.id, searchId, homeId, fetchImpl);
    if (!result.ok) {
      if (isListingLimitFailure(result)) {
        limit = result;
        break;
      }
      return result;
    }
    if (result.attempted) tried += 1;
    if (result.found) found += 1;
  }
  revalidatePath(`/s/${searchId}`);
  return { ok: true, found, tried, ...(limit ? { limit } : {}) };
}

// Results go back to the bulk sheet (useActionState), so a bad paste keeps its text. Success
// goes to the list with the counts sentence, as before.
export async function importHomesAction(_previous: ImportFormState, formData: FormData): Promise<ImportFormState> {
  const searchId = String(formData.get("searchId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const links = String(formData.get("links") ?? "");
  const fetchImpl = await censusFetch();
  const homeIds: string[] = [];
  const result = await importHomes(session.user.id, searchId, links, await listingFetch(), homeId => { homeIds.push(homeId); });
  scheduleHomeResolutions(after, session.user.id, searchId, homeIds, { fetchImpl });
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) return { ok: false, code: result.code };
  return { ok: true, href: `/s/${searchId}?list=${encodeURIComponent(result.copy)}` };
}

// Returns to the form instead of redirecting with ?error=, so nothing typed or read is lost.
// The form opens the new home on success.
export async function saveHomeAction(_previous: HomeFormState, formData: FormData): Promise<HomeFormState> {
  const searchId = String(formData.get("searchId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const facts = readFacts(formData);
  if (!facts.ok) return { ok: false, code: "validation", field: facts.field };
  const fetchImpl = await censusFetch();
  const factsDeps = await propertyFactsDeps();
  const result = await saveHome(session.user.id, searchId, {
    url: String(formData.get("url") ?? ""),
    facts: facts.facts,
    imageUrl: textOrNull(formData, "imageUrl"),
    photoUrls: postedPhotoUrls(formData),
    readReceipt: postedReceipt(formData),
    revisedFields: postedRevisions(formData),
  });
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok && result.code === "duplicate_home") return { ok: false, code: result.code, homeId: result.homeId };
  if (!result.ok && linkCodes.has(result.code)) return { ok: false, code: result.code, field: "url" };
  if (!result.ok) return { ok: false, code: result.code };
  scheduleHomeResolution(after, session.user.id, searchId, result.homeId, { fetchImpl }, async (homeId, resolution) => {
    if (!["denied", "raced", "interrupted", "pending"].includes(resolution.status)) await ensureHomeFacts(session.user.id, searchId, homeId, factsDeps);
  });
  return { ok: true, homeId: result.homeId };
}

export async function updateHomeAction(_previous: HomeFormState, formData: FormData): Promise<HomeFormState> {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const facts = readFacts(formData);
  if (!facts.ok) return { ok: false, code: "validation", field: facts.field };
  // The image and gallery fields are present only after a re-read of the listing.
  const reread =
    formData.has("imageUrl") || formData.has("photoUrls") || formData.has("readReceipt") || formData.has("revisedFields")
      ? {
          ...(formData.has("imageUrl") ? { imageUrl: textOrNull(formData, "imageUrl") } : {}),
          ...(formData.has("photoUrls") ? { photoUrls: postedPhotoUrls(formData) } : {}),
          ...(formData.has("readReceipt") ? { readReceipt: postedReceipt(formData) } : {}),
          ...(formData.has("revisedFields") ? { revisedFields: postedRevisions(formData) } : {}),
        }
      : undefined;
  const fetchImpl = await censusFetch();
  const factsDeps = await propertyFactsDeps();
  const result = await updateHome(session.user.id, searchId, homeId, facts.facts, reread, (savedHomeId) => {
    scheduleHomeResolution(after, session.user.id, searchId, savedHomeId, { fetchImpl }, async (resolvedHomeId, resolution) => {
      if (!["denied", "raced", "interrupted", "pending"].includes(resolution.status)) await ensureHomeFacts(session.user.id, searchId, resolvedHomeId, factsDeps);
    });
  });
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) return { ok: false, code: result.code };
  return { ok: true, homeId: result.homeId };
}

export async function completePhotoAction(searchId: string, homeId: string, storageKey: string) {
  const session = await getSession();
  return completePhoto(session?.user.id ?? null, searchId, homeId, storageKey);
}

export async function removeHomesAction(searchId: string, homeIds: string[]) {
  const cleanupAfter = homeRemovalAfter(after);
  const session = await getSession();
  const result = await deleteHomes(session?.user.id ?? null, searchId, homeIds, cleanupAfter);
  if (!result.ok) return result;
  revalidatePath(`/s/${searchId}`);
  return { ok: true as const, removed: result.removed.length, kept: result.kept.length, missing: result.missing.length };
}

export async function deleteHomeAction(formData: FormData) {
  const cleanupAfter = homeRemovalAfter(after);
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  if (!searchIdPattern.test(searchId) || !searchIdPattern.test(homeId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const result = await deleteHome(session.user.id, searchId, homeId, cleanupAfter);
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`/s/${searchId}/homes/${homeId}?error=${result.code}`);
  redirect(`/s/${searchId}`);
}

export async function deletePhotoAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  const photoId = String(formData.get("photoId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const result = await deletePhoto(session.user.id, searchId, homeId, photoId);
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`/s/${searchId}/homes/${homeId}?error=${result.code}`);
  redirect(`/s/${searchId}/homes/${homeId}`);
}
