import { getEnv } from "../env-runtime";
import { randomUUID } from "node:crypto";
import { captureBarrier, journalChange } from "../notifications/capture";
import { listingReceiptFields } from "./listing-receipt-core";
import { lockSearchFence } from "../data-rights/guards";
import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { requireMember, requireRenderMember, type Role } from "../authz";
import { readRenderBrief } from "../request-reads";
import { readRenderPeople } from "../searches/people";
import { effectiveBrief, type TraitFacts } from "../brief/model";
import { normalizeTraits, storedTraits } from "../brief/parse";
import { missSentence } from "../brief/miss";
import { briefFit, scoreBrief, type BriefScore, type Fit, type Pile } from "../brief/score";
import { readCriteria, scoreHome } from "../criteria/commands";
import type { OverallMatch } from "../criteria/evaluate";
import { getDb } from "../db/client";
import { homes, offerIntents, photoUploads, photos, user } from "../db/schema";
import { postalIdentity, samePostalHome } from "../listings/address-match";
import { acceptListingImageUrl, acceptListingPhotoUrls } from "../listings/image-url";
import { displayHostFor, parseListingUrl, type Source } from "../listings/parse-url";
import { homeCap } from "../limits";
import { logEvent } from "../log";
import { addressKey, clearedJurisdictions, currentJurisdictions, type Jurisdictions } from "../jurisdictions/model";
import { personName } from "../names";
import { matchesHomeFilters } from "./filter-list";
import { isHomeGroup } from "./group-list";
import { homeRemovalStartBudgetMs, removeHomeFiles, type RemovalAfter } from "../photos/remove-home-files";
import {
  readCommentCounts,
  readHomeCollaboration,
  readListVotes,
  type CommentView,
  type HouseholdNoteView,
  type ListVoter,
  type Tally,
  type VoteView,
} from "./collaborate";
import { readHomeOffers, type OfferIntentView } from "../offers/read";
import { listingDisplayOff } from "../listings/site-controls";
import { listingImageUrl, listingPhotoUrls, mapHomeFacts, maskListingFacts, userProvenance } from "./dto";
import { cardPhotoCap, listingPhotos, type UploadedPhoto } from "./gallery";
import { listingSources } from "./listing-photos";

export { homeCap };

const readSources: readonly string[] = listingSources;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxMoney = 10_000_000_000;
const states = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);
const propertyTypes = new Set([
  "single_family", "condo", "townhouse", "multi_family", "manufactured", "land", "other",
]);
const statuses = new Set(["active", "pending", "contingent", "sold", "off_market", "unsure"]);
const immutableKeys = ["source_url", "canonical_url", "source", "source_listing_id"] as const;

const factFields = [
  ["addressLine", "address_line"],
  ["city", "city"],
  ["state", "state"],
  ["zip", "zip"],
  ["priceCents", "price_cents"],
  ["beds", "beds"],
  ["baths", "baths"],
  ["sqft", "sqft"],
  ["lotSqft", "lot_sqft"],
  ["hoaMonthlyCents", "hoa_monthly_cents"],
  ["taxAnnualCents", "tax_annual_cents"],
  ["yearBuilt", "year_built"],
  ["daysOnMarket", "days_on_market"],
  ["propertyType", "property_type"],
  ["status", "status"],
  ["parkingSpaces", "parking_spaces"],
  ["garage", "garage"],
  ["summary", "summary"],
] as const;

type FactKey = (typeof factFields)[number][0];
type FactColumn = (typeof factFields)[number][1];
type FactValue = string | number | boolean | null;

export type HomeFactsInput = {
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  priceCents?: number | null;
  beds?: number | null;
  baths?: number | null;
  sqft?: number | null;
  lotSqft?: number | null;
  hoaMonthlyCents?: number | null;
  taxAnnualCents?: number | null;
  yearBuilt?: number | null;
  daysOnMarket?: number | null;
  propertyType?: string | null;
  status?: string | null;
  parkingSpaces?: number | null;
  garage?: boolean | null;
  summary?: string | null;
  traits?: TraitFacts | null;
  source_url?: unknown;
  canonical_url?: unknown;
  source?: unknown;
  source_listing_id?: unknown;
};

export type HomeDetail = {
  id: string;
  searchId: string;
  source: Source;
  sourceListingId: string | null;
  sourceUrl: string;
  canonicalUrl: string;
  displayHost: string;
  imageUrl: string | null;
  // The listing's photos in site order (docs/specs/listing-gallery.md); the first is imageUrl.
  listingPhotoUrls: string[];
  jurisdictions: Jurisdictions;
  // Facts hidden because their site's display is off and they came from the listing (RLT-82a-2b/2c).
  hiddenFacts: string[];
  facts: {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    priceCents: number | null;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
    lotSqft: number | null;
    hoaMonthlyCents: number | null;
    taxAnnualCents: number | null;
    yearBuilt: number | null;
    daysOnMarket: number | null;
    propertyType: string | null;
    status: string | null;
    parkingSpaces: number | null;
    garage: boolean | null;
    summary: string | null;
  };
  traits: TraitFacts;
  provenance: Record<string, "user" | "listing">;
  attribution: null;
  added: { userId: string; name: string; formerMember: boolean; createdAt: string };
  // The household's uploads in position order, after the listing photos in the gallery
  // (docs/specs/listing-gallery.md). addedBy is the uploader's personName; mine is the viewer's own.
  photos: { id: string; url: string; position: number; canDelete: boolean; addedBy: string; mine: boolean }[];
  match: {
    overall: OverallMatch;
    criteria: {
      criterionId: string;
      label: string;
      polarity: "must_have" | "must_not";
      result: "pass" | "fail" | "unknown";
    }[];
  };
  tally: Tally;
  votes: VoteView[];
  myVote: { vote: "yes" | "maybe" | "no"; note: string | null } | null;
  comments: CommentView[];
  offerIntent: OfferIntentView | null;
  offerHistory: OfferIntentView[];
  can: {
    editFacts: boolean;
    deleteHome: boolean;
    vote: boolean;
    comment: boolean;
    addHouseholdNote: boolean;
    createOffer: boolean;
    editOffer: boolean;
    deleteOffer: boolean;
    sendOffer: boolean;
    withdrawOffer: boolean;
    acknowledgeOffer: boolean;
  };
  householdNotes?: HouseholdNoteView[];
  brief: BriefScore | null;
};

export type HomeListItem = {
  id: string;
  city: string | null;
  state: string | null;
  addressLine: string | null;
  zip: string | null;
  priceCents: number | null;
  priceHidden: boolean;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  lotSqft: number | null;
  status: string | null;
  source: Source;
  canonicalUrl: string;
  displayHost: string;
  imageUrl: string | null;
  // The first 12 listing photos, all a card shows (docs/specs/listing-gallery.md § Homes list
  // cards), and how many the home has.
  listingPhotoUrls: string[];
  listingPhotoCount: number;
  // A listing-site home whose gallery was never read: what Get listing photos tries.
  missingListingPhotos: boolean;
  // The household's uploads that fit on the card after the listing photos (12 in all), and how many
  // the home has. The card's gallery is lib/homes/gallery.ts cardGallery.
  uploadedPhotos: UploadedPhoto[];
  uploadedPhotoCount: number;
  // The first uploaded photo.
  coverPhotoUrl: string | null;
  matchOverall: OverallMatch;
  firstFailLabel: string | null;
  pile: Pile | null;
  fitLabel: string | null;
  bonusLabel: string | null;
  briefFailLabel: string | null;
  briefFailLabels: string[];
  tally: Tally;
  myVote: "yes" | "maybe" | "no" | null;
  // Active members who voted, in role order (buyer, partner, family, realtor), then by name.
  voters: ListVoter[];
  // Null until the buyer saves a brief with at least one required rule.
  fit: Fit | null;
  // The first failed rule as a short sentence ("Lot is under 1 acre"), or null.
  missLabel: string | null;
  commentCount: number;
  waitingOnRealtor: boolean;
  canRemove: boolean;
  addedByUserId: string;
  addedByName: string;
  formerMember: boolean;
  createdAt: string;
  propertyType: string | null;
};

export type HomeSaver = {
  userId: string;
  name: string;
  formerMember: boolean;
};

export type HomeListFilters = {
  match?: string;
  myVote?: string;
  status?: string;
  minBeds?: number;
  maxPriceCents?: number;
  q?: string;
  group?: string;
  addedBy?: string;
  propertyType?: string;
  site?: string;
  minBaths?: number;
  addedFrom?: string;
  addedThrough?: string;
};

const matchFilters = new Set(["any", "pass", "fail", "unknown", "unevaluated"]);
const voteFilters = new Set(["any", "yes", "maybe", "no", "unvoted"]);
const statusFilters = new Set([
  "any",
  "active",
  "pending",
  "contingent",
  "sold",
  "off_market",
  "unsure",
  "not_entered",
]);
const siteFilters = new Set(["any", "zillow", "redfin", "realtor", "other"]);
const propertyFilters = new Set(["any", "not_entered", ...propertyTypes]);

type SaveResult =
  | { ok: true; homeId: string }
  | { ok: false; code: "duplicate_home"; homeId: string }
  | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "validation" | "home_cap" | "invalid_url" | "https_required" | "host_not_allowed" };

type HomeInsertTx = { execute: (query: SQL) => Promise<unknown> };

let beforeHomeInsert: ((tx: HomeInsertTx) => Promise<void>) | null = null;
let homeInsertAttempts = 0;

export function setBeforeHomeInsertForTests(hook: ((tx: HomeInsertTx) => Promise<void>) | null) {
  beforeHomeInsert = hook;
}

export function resetHomeInsertAttemptsForTests() {
  homeInsertAttempts = 0;
}

export function homeInsertAttemptsForTests() {
  return homeInsertAttempts;
}

function postgresErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  const record = error as { code?: unknown; cause?: unknown };
  if (typeof record.code === "string" && /^[0-9A-Z]{5}$/.test(record.code)) return record.code;
  return postgresErrorCode(record.cause);
}

function pgCode(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  const record = error as { code?: unknown; cause?: unknown; message?: unknown };
  const code = postgresErrorCode(error);
  if (code) return code;
  if (record.cause) {
    const nested = pgCode(record.cause);
    if (nested) return nested;
  }
  const message = typeof record.message === "string" ? record.message : "";
  if (message.includes("duplicate key")) return "23505";
  if (message.includes("violates check")) return "23514";
  return null;
}

function firstRow(result: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(result)) return result[0] as Record<string, unknown> | undefined;
  if (typeof result === "object" && result && "rows" in result) {
    const rows = (result as { rows: unknown }).rows;
    if (Array.isArray(rows)) return rows[0] as Record<string, unknown> | undefined;
  }
  return undefined;
}

function blank(value: unknown) {
  return value == null || (typeof value === "string" && value.trim() === "");
}

function integerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function halfStep(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 99 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

function normalizeFact(key: FactKey, value: unknown): { ok: true; value: FactValue } | { ok: false } {
  if (blank(value)) return { ok: true, value: null };
  if (key === "addressLine" || key === "city" || key === "summary" || key === "zip" || key === "state") {
    if (typeof value !== "string") return { ok: false };
    const text = value.trim();
    if (key === "addressLine" && text.length > 200) return { ok: false };
    if (key === "city" && text.length > 80) return { ok: false };
    if (key === "summary" && text.length > 500) return { ok: false };
    if (key === "state") {
      const state = text.toUpperCase();
      if (!states.has(state)) return { ok: false };
      return { ok: true, value: state };
    }
    if (key === "zip" && !/^\d{5}(-\d{4})?$/.test(text)) return { ok: false };
    return { ok: true, value: text };
  }
  if (key === "propertyType" || key === "status") {
    if (typeof value !== "string") return { ok: false };
    const text = value.trim();
    if (key === "propertyType" && !propertyTypes.has(text)) return { ok: false };
    if (key === "status" && !statuses.has(text)) return { ok: false };
    return { ok: true, value: text };
  }
  if (key === "garage") {
    if (typeof value !== "boolean") return { ok: false };
    return { ok: true, value };
  }
  if (typeof value !== "number") return { ok: false };
  if (key === "priceCents" && !integerIn(value, 1, maxMoney)) return { ok: false };
  if ((key === "hoaMonthlyCents" || key === "taxAnnualCents") && !integerIn(value, 0, maxMoney)) return { ok: false };
  if (key === "beds" && !integerIn(value, 0, 99)) return { ok: false };
  if ((key === "baths" || key === "parkingSpaces") && !halfStep(value)) return { ok: false };
  if ((key === "sqft" || key === "lotSqft") && !integerIn(value, 1, 1_000_000)) return { ok: false };
  if (key === "yearBuilt" && !integerIn(value, 1700, 2100)) return { ok: false };
  if (key === "daysOnMarket" && !integerIn(value, 0, 100000)) return { ok: false };
  return { ok: true, value };
}

function columnFor(key: FactKey): FactColumn {
  const found = factFields.find((field) => field[0] === key);
  if (!found) throw new Error("fact");
  return found[1];
}

function readFacts(input: HomeFactsInput | undefined, mode: "insert" | "patch") {
  const values: Partial<Record<FactKey, FactValue>> = {};
  if (!input) return { ok: true as const, values };
  for (const [key] of factFields) {
    if (!Object.prototype.hasOwnProperty.call(input, key) || input[key] === undefined) continue;
    const normalized = normalizeFact(key, input[key]);
    if (!normalized.ok) return { ok: false as const, code: "validation" as const };
    if (mode === "insert" && normalized.value == null) continue;
    values[key] = normalized.value;
  }
  return { ok: true as const, values };
}

const traitKeys = ["hvac", "foundation", "garageStalls", "stories", "neighbors", "hoa", "subdivision", "jurisdiction", "carpet", "road", "outbuilding", "fenced", "finishedBasement", "appliances"] as const;

// Preserve intent: normalization must not turn an absent key into a clear.
export function normalizeHomeFacts(input: HomeFactsInput = {}) {
  if (immutableKeys.some(key => Object.prototype.hasOwnProperty.call(input, key))) return { ok: false as const, code: "validation" as const };
  const read = readFacts(input, "patch");
  if (!read.ok) return read;
  const facts = { ...read.values } as HomeFactsInput;
  if (input.traits !== undefined) {
    const normalized = normalizeTraits(input.traits);
    if (!normalized.ok) return { ok: false as const, code: "validation" as const };
    if (input.traits === null) facts.traits = null;
    else {
      facts.traits = {};
      for (const key of traitKeys) {
        if (input.traits[key] === undefined) continue;
        (facts.traits as Record<string, unknown>)[key] = normalized.traits[key] ?? null;
      }
    }
  }
  return { ok: true as const, facts };
}

export type HomeReadOrigin = { readReceipt?: unknown; revisedFields?: unknown };

function origins(actorId: string, searchId: string, canonicalUrl: string, facts: HomeFactsInput, context: HomeReadOrigin) {
  const env = getEnv();
  return env.LISTING_PROVENANCE_ENABLED
    ? listingReceiptFields(context.readReceipt, { actorId, searchId, canonicalUrl }, facts, context.revisedFields, env.AUTH_SECRET)
    : new Set<string>();
}

function applyFacts(provenance: Record<string, "user" | "listing">, values: Partial<Record<FactKey, FactValue>>, listing = new Set<string>()) {
  const next = { ...provenance };
  const columns: Partial<Record<FactColumn, FactValue>> = {};
  for (const [key, value] of Object.entries(values) as [FactKey, FactValue][]) {
    const column = columnFor(key);
    columns[column] = value;
    if (value == null) delete next[column];
    else next[column] = listing.has(key) ? "listing" : "user";
  }
  return { provenance: next, columns };
}

function realCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function normalizeFilters(filters?: HomeListFilters) {
  const match = filters?.match ?? "any";
  const myVote = filters?.myVote ?? "any";
  const status = filters?.status ?? "any";
  const group = filters?.group ?? "pile";
  const addedBy = filters?.addedBy ?? "any";
  const propertyType = filters?.propertyType ?? "any";
  const site = filters?.site ?? "any";
  const q = filters?.q?.trim() ?? "";
  if (!matchFilters.has(match) || !voteFilters.has(myVote) || !statusFilters.has(status)) {
    return { ok: false as const, code: "validation" as const };
  }
  if (!isHomeGroup(group) || !propertyFilters.has(propertyType) || !siteFilters.has(site)) {
    return { ok: false as const, code: "validation" as const };
  }
  if (addedBy !== "any" && !uuidPattern.test(addedBy)) return { ok: false as const, code: "validation" as const };
  if (q.length > 200) return { ok: false as const, code: "validation" as const };
  if (filters?.addedFrom && !realCalendarDate(filters.addedFrom)) {
    return { ok: false as const, code: "validation" as const };
  }
  if (filters?.addedThrough && !realCalendarDate(filters.addedThrough)) {
    return { ok: false as const, code: "validation" as const };
  }
  if (filters?.minBeds != null && (typeof filters.minBeds !== "number" || !Number.isFinite(filters.minBeds))) {
    return { ok: false as const, code: "validation" as const };
  }
  if (filters?.minBaths != null && (typeof filters.minBaths !== "number" || !Number.isFinite(filters.minBaths))) {
    return { ok: false as const, code: "validation" as const };
  }
  if (
    filters?.maxPriceCents != null &&
    (typeof filters.maxPriceCents !== "number" || !Number.isInteger(filters.maxPriceCents))
  ) {
    return { ok: false as const, code: "validation" as const };
  }
  return {
    ok: true as const,
    filters: {
      match,
      myVote,
      status,
      minBeds: filters?.minBeds,
      maxPriceCents: filters?.maxPriceCents,
      q: q || undefined,
      group,
      addedBy,
      propertyType,
      site,
      minBaths: filters?.minBaths,
      addedFrom: filters?.addedFrom,
      addedThrough: filters?.addedThrough,
    },
  };
}

function canFor(role: Role, openStatus: "draft" | "sent" | "acknowledged" | null): HomeDetail["can"] {
  const household = role === "buyer" || role === "partner";
  const buyer = role === "buyer";
  return {
    editFacts: household,
    deleteHome: household,
    vote: true,
    comment: true,
    addHouseholdNote: household,
    createOffer: buyer && openStatus == null,
    editOffer: buyer && openStatus === "draft",
    deleteOffer: buyer && openStatus === "draft",
    sendOffer: buyer && openStatus === "draft",
    withdrawOffer: buyer && (openStatus === "sent" || openStatus === "acknowledged"),
    acknowledgeOffer: role === "realtor" && openStatus === "sent",
  };
}

function canDeletePhoto(role: Role, actorId: string, uploadedBy: string) {
  if (role === "buyer") return true;
  return role === "partner" && uploadedBy === actorId;
}

async function member(actorUserId: string | null, searchId: string, allowed?: readonly Role[]) {
  return requireMember(actorUserId, searchId, allowed);
}

async function loadHome(searchId: string, homeId: string) {
  if (!uuidPattern.test(homeId)) return null;
  const [row] = await getDb()
    .select()
    .from(homes)
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
  return row ?? null;
}

function photoUrl(photoId: string) {
  return `/api/photos/${photoId}`;
}

async function findByListing(
  tx: Pick<ReturnType<typeof getDb>, "select">,
  searchId: string,
  source: Source,
  sourceListingId: string,
) {
  const [row] = await tx
    .select({ id: homes.id })
    .from(homes)
    .where(
      and(eq(homes.searchId, searchId), eq(homes.source, source), eq(homes.sourceListingId, sourceListingId)),
    );
  return row?.id ?? null;
}

async function findByCanonical(tx: Pick<ReturnType<typeof getDb>, "select">, searchId: string, canonicalUrl: string) {
  const [row] = await tx
    .select({ id: homes.id })
    .from(homes)
    .where(and(eq(homes.searchId, searchId), eq(homes.canonicalUrl, canonicalUrl)));
  return row?.id ?? null;
}

export async function saveHome(
  actorUserId: string | null,
  searchId: string,
  input: { url: string; facts?: HomeFactsInput; imageUrl?: unknown; photoUrls?: unknown } & HomeReadOrigin,
): Promise<SaveResult> {
  const access = await member(actorUserId, searchId);
  if (!access.ok) return access;
  const sourceUrl = input.url.trim();
  const parsed = parseListingUrl(sourceUrl);
  if (!parsed.ok) return parsed;
  const facts = readFacts(input.facts, "insert");
  if (!facts.ok) return facts;
  let traitFacts: TraitFacts = {};
  if (input.facts && Object.prototype.hasOwnProperty.call(input.facts, "traits")) {
    const normalized = normalizeTraits(input.facts.traits);
    if (!normalized.ok) return { ok: false as const, code: "validation" as const };
    traitFacts = normalized.traits;
  }
  const normalized = normalizeHomeFacts(input.facts);
  if (!normalized.ok) return normalized;
  const listing = origins(access.userId, searchId, parsed.canonicalUrl, normalized.facts, input);
  const applied = applyFacts({}, facts.values, listing);
  if (getEnv().LISTING_PROVENANCE_ENABLED) {
    for (const [key, value] of Object.entries(traitFacts)) {
      if (value != null) applied.provenance[`traits.${key}`] = listing.has(`traits.${key}`) ? "listing" : "user";
    }
  }
  // A posted image and gallery are user-controlled. A URL the allowlist refuses is dropped, not an
  // error. Only a read posts a gallery, and a gallery with photos sets the cover to its first
  // (docs/specs/listing-gallery.md § Store).
  // While the site's display is off, no listing media is stored at all: the gallery stays null, so
  // the home remains a Get listing photos candidate (docs/specs/listing-feed.md § Pre-beta mitigations).
  const mediaOff = (await listingDisplayOff()).has(parsed.source);
  const gallery = mediaOff ? null : acceptListingPhotoUrls(input.photoUrls, parsed.source);
  const imageUrl = mediaOff ? null : gallery?.[0] ?? acceptListingImageUrl(input.imageUrl, parsed.source);
  const saved = await getDb().transaction(async (tx) => {
    await captureBarrier(tx);
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('home-cap'), hashtext(${searchId}))`);
    const existing = parsed.sourceListingId
      ? await findByListing(tx, searchId, parsed.source, parsed.sourceListingId)
      : await findByCanonical(tx, searchId, parsed.canonicalUrl);
    if (existing) return { ok: false as const, code: "duplicate_home" as const, homeId: existing };
    const addressLine = typeof applied.columns.address_line === "string" ? applied.columns.address_line : null;
    const city = typeof applied.columns.city === "string" ? applied.columns.city : null;
    const zip = typeof applied.columns.zip === "string" ? applied.columns.zip : null;
    const incoming = postalIdentity(addressLine, city, zip);
    if (incoming) {
      const posted = await tx
        .select({ id: homes.id, addressLine: homes.addressLine, city: homes.city, zip: homes.zip })
        .from(homes)
        .where(eq(homes.searchId, searchId))
        .limit(homeCap);
      for (const row of posted) {
        const other = postalIdentity(row.addressLine, row.city, row.zip);
        if (other && samePostalHome(incoming, other)) {
          return { ok: false as const, code: "duplicate_home" as const, homeId: row.id };
        }
      }
    }
    const [counted] = await tx.select({ n: count() }).from(homes).where(eq(homes.searchId, searchId));
    if (Number(counted?.n ?? 0) >= homeCap) return { ok: false as const, code: "home_cap" as const };
    // Hook runs before the savepoint so the winning row is still visible after rollback.
    if (beforeHomeInsert) await beforeHomeInsert(tx);
    try {
      const homeId = await tx.transaction(async (inner) => {
        const capture = await captureBarrier(inner);
        homeInsertAttempts += 1;
        const [row] = await inner
          .insert(homes)
          .values({
            searchId,
            source: parsed.source,
            sourceListingId: parsed.sourceListingId,
            sourceUrl,
            canonicalUrl: parsed.canonicalUrl,
            savedByUserId: access.userId,
            fieldProvenance: applied.provenance,
            addressLine: (applied.columns.address_line ?? null) as string | null,
            city: (applied.columns.city ?? null) as string | null,
            state: (applied.columns.state ?? null) as string | null,
            zip: (applied.columns.zip ?? null) as string | null,
            priceCents: (applied.columns.price_cents ?? null) as number | null,
            beds: (applied.columns.beds ?? null) as number | null,
            baths: (applied.columns.baths ?? null) as number | null,
            sqft: (applied.columns.sqft ?? null) as number | null,
            lotSqft: (applied.columns.lot_sqft ?? null) as number | null,
            hoaMonthlyCents: (applied.columns.hoa_monthly_cents ?? null) as number | null,
            taxAnnualCents: (applied.columns.tax_annual_cents ?? null) as number | null,
            yearBuilt: (applied.columns.year_built ?? null) as number | null,
            daysOnMarket: (applied.columns.days_on_market ?? null) as number | null,
            propertyType: (applied.columns.property_type ?? null) as string | null,
            status: (applied.columns.status ?? null) as string | null,
            parkingSpaces: (applied.columns.parking_spaces ?? null) as number | null,
            garage: (applied.columns.garage ?? null) as boolean | null,
            summary: (applied.columns.summary ?? null) as string | null,
            imageUrl,
            listingPhotoUrls: gallery,
            traitFacts,
          })
          .returning({ id: homes.id });
        if (!row) throw new Error("home insert failed");
        await journalChange(inner, capture, { searchId, kind: "home.added", originId: row.id, actorUserId: access.userId, homeId: row.id });
        return row.id;
      });
      return { ok: true as const, homeId };
    } catch (error) {
      const code = pgCode(error);
      if (code === "23505") {
        const winner = parsed.sourceListingId
          ? (await findByListing(tx, searchId, parsed.source, parsed.sourceListingId)) ??
            (await findByCanonical(tx, searchId, parsed.canonicalUrl))
          : await findByCanonical(tx, searchId, parsed.canonicalUrl);
        if (winner) return { ok: false as const, code: "duplicate_home" as const, homeId: winner };
      }
      if (code === "23514") return { ok: false as const, code: "validation" as const };
      throw error;
    }
  });
  if (saved.ok) {
    logEvent({ msg: "home created", event: "home.created", userId: access.userId, searchId, homeId: saved.homeId });
  }
  return saved;
}

export async function updateHome(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  patch: HomeFactsInput,
  reread?: { imageUrl?: unknown; photoUrls?: unknown } & HomeReadOrigin,
  onAddressChanged?: (homeId: string) => void,
) {
  const access = await member(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false as const, code: "not_found" as const };
  const normalized = normalizeHomeFacts(patch);
  if (!normalized.ok) return normalized;
  const facts = normalized.facts;
  // Read before the transaction; a re-read never stores media for a display-off site.
  const displayOff = reread ? await listingDisplayOff() : new Set<string>();
  const result = await getDb().transaction(async tx => {
    const capture = await captureBarrier(tx);
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const [row] = await tx.select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, searchId))).for("update");
    if (!row) return { ok: false as const, code: "not_found" as const };
    const listing = origins(access.userId, searchId, row.canonicalUrl, facts, reread ?? {});
    const provenance = { ...row.fieldProvenance };
    const changes: Partial<typeof homes.$inferInsert> = {};
    const current = mapHomeFacts(row);
    for (const [key, column] of factFields) {
      if (!Object.prototype.hasOwnProperty.call(facts, key)) continue;
      const value = facts[key] as FactValue;
      if (value === current[key]) continue;
      (changes as Record<string, unknown>)[key] = value;
      if (value === null) delete provenance[column];
      else provenance[column] = listing.has(key) ? "listing" : "user";
    }
    if (facts.traits !== undefined) {
      const next = { ...row.traitFacts };
      const keys = facts.traits === null ? Object.keys(next) : Object.keys(facts.traits);
      for (const key of keys) {
        const value = facts.traits === null ? null : (facts.traits as Record<string, unknown>)[key];
        if (value === ((next as Record<string, unknown>)[key] ?? null)) continue;
        if (value === null) { delete (next as Record<string, unknown>)[key]; delete provenance[`traits.${key}`]; }
        else {
          (next as Record<string, unknown>)[key] = value;
          if (getEnv().LISTING_PROVENANCE_ENABLED) provenance[`traits.${key}`] = listing.has(`traits.${key}`) ? "listing" : "user";
          else delete provenance[`traits.${key}`];
        }
      }
      if (JSON.stringify(next) !== JSON.stringify(row.traitFacts)) changes.traitFacts = next;
    }
    const materialChange = Object.keys(changes).length > 0;
    if (JSON.stringify(provenance) !== JSON.stringify(row.fieldProvenance)) changes.fieldProvenance = provenance;
    // Origin metadata alone is not a photo re-read. Empty listing galleries retain the cover.
    const mediaOff = displayOff.has(row.source);
    const nextGallery = !mediaOff && reread && Object.prototype.hasOwnProperty.call(reread, "photoUrls")
      ? acceptListingPhotoUrls(reread.photoUrls, row.source as Source) : null;
    const nextImage = mediaOff ? null : nextGallery?.[0] ?? (reread ? acceptListingImageUrl(reread.imageUrl, row.source as Source) : null);
    if (nextGallery && JSON.stringify(nextGallery) !== JSON.stringify(row.listingPhotoUrls)) changes.listingPhotoUrls = nextGallery;
    if (nextImage && nextImage !== row.imageUrl) changes.imageUrl = nextImage;
    const nextAddress = { addressLine: row.addressLine, city: row.city, state: row.state, zip: row.zip, ...changes };
    const addressChanged = addressKey(row) !== addressKey(nextAddress);
    if (!Object.keys(changes).length) return { ok: true as const, homeId: row.id, addressChanged: false, changed: false };
    await tx.update(homes).set({ ...changes, ...(addressChanged ? clearedJurisdictions : {}), updatedAt: new Date() })
      .where(and(eq(homes.id, row.id), eq(homes.searchId, searchId)));
    if (materialChange) await journalChange(tx, capture, { searchId, kind: "home.updated", originId: randomUUID(), actorUserId: access.userId, homeId: row.id });
    return { ok: true as const, homeId: row.id, addressChanged, changed: true };
  }).catch(error => {
    if (postgresErrorCode(error) === "23514") return { ok: false as const, code: "validation" as const };
    throw error;
  });
  if (!result.ok) return result;
  if (result.changed) await logEvent({ msg: "home updated", event: "home.updated", userId: access.userId, searchId, homeId: result.homeId });
  if (result.addressChanged) onAddressChanged?.(result.homeId);
  return { ok: true as const, homeId: result.homeId };
}

// docs/specs/search-management.md: homes first, then intents, both in id order.
export async function deleteHomes(actorUserId: string | null, searchId: string, homeIds: string[], after?: RemovalAfter) {
  const deadline = Date.now() + homeRemovalStartBudgetMs;
  const access = await member(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  if (!Array.isArray(homeIds) || homeIds.some((id) => typeof id !== "string" || !uuidPattern.test(id))) {
    return { ok: false as const, code: "validation" as const };
  }
  const ids = [...new Set(homeIds.map((id) => id.toLowerCase()))].sort();
  if (ids.length === 0 || ids.length > 200) return { ok: false as const, code: "validation" as const };
  let result;
  try {
    result = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
      const locked = await tx.select({ id: homes.id }).from(homes)
        .where(and(eq(homes.searchId, searchId), inArray(homes.id, ids)))
        .orderBy(asc(homes.id)).for("update");
      const found = locked.map((row) => row.id);
      const existing = new Set(found);
      const missing = ids.filter((id) => !existing.has(id));
      if (!found.length) return { removed: [], kept: [], missing, keys: [] };
      const blocked = new Set<string>();
      // Historical fixture schemas may predate offers.
      const present = await tx.execute(sql`select to_regclass('public.offer_intents') as reg`);
      if (firstRow(present)?.reg != null) {
        const intents = await tx.select({ homeId: offerIntents.homeId, status: offerIntents.status })
          .from(offerIntents).where(inArray(offerIntents.homeId, found))
          .orderBy(asc(offerIntents.id)).for("update");
        for (const intent of intents) {
          if (["sent", "acknowledged", "withdrawn"].includes(intent.status)) blocked.add(intent.homeId);
        }
      }
      const kept = found.filter((id) => blocked.has(id));
      const removed = found.filter((id) => !blocked.has(id));
      if (!removed.length) return { removed, kept, missing, keys: [] };
      const photoKeys = await tx.select({ storageKey: photos.storageKey }).from(photos)
        .where(inArray(photos.homeId, removed));
      const uploadKeys = await tx.select({ storageKey: photoUploads.storageKey }).from(photoUploads)
        .where(and(inArray(photoUploads.homeId, removed), isNull(photoUploads.completedAt)));
      await tx.delete(homes).where(inArray(homes.id, removed));
      return { removed, kept, missing, keys: [...photoKeys, ...uploadKeys].map((row) => row.storageKey) };
    });
  } catch (error) {
    logEvent({ level: "error", msg: "home removal failed", event: "home.remove_failed", code: postgresErrorCode(error) ?? "unknown" });
    return { ok: false as const, code: "remove_failed" as const };
  }
  if (result.ok === false) return result;
  for (const homeId of result.removed) {
    logEvent({ msg: "home deleted", event: "home.deleted", userId: access.userId, searchId, homeId });
  }
  if (result.keys.length) {
    const cleanup = (stopAt = deadline) => removeHomeFiles(result.keys, stopAt);
    if (after) after(cleanup);
    else await cleanup();
  }
  return { ok: true as const, removed: result.removed, kept: result.kept, missing: result.missing };
}

export async function deleteHome(actorUserId: string | null, searchId: string, homeId: string, after?: RemovalAfter) {
  if (!uuidPattern.test(homeId)) {
    const access = await member(actorUserId, searchId, ["buyer", "partner"]);
    return access.ok ? { ok: false as const, code: "not_found" as const } : access;
  }
  const result = await deleteHomes(actorUserId, searchId, [homeId], after);
  if (!result.ok) return result;
  if (result.kept.length) return { ok: false as const, code: "offer_history_exists" as const };
  if (result.missing.length) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, homeId };
}

async function loadAdded(searchId: string, userId: string, createdAt: Date): Promise<HomeDetail["added"]> {
  const { people, members } = await readRenderPeople(searchId, [userId]);
  const person = people.get(userId);
  const membership = members.get(userId);
  return { userId, name: person ? personName(person) : "Former member", formerMember: !membership || membership.removedAt != null, createdAt: createdAt.toISOString() };
}

export async function getHome(actorUserId: string | null, searchId: string, homeId: string) {
  const access = await requireRenderMember(actorUserId, searchId);
  if (!access.ok) return access;
  const row = await loadHome(searchId, homeId);
  if (!row) return { ok: false as const, code: "not_found" as const };
  const [photoRows, collaboration, offers, savedBrief, added, rules, displayOff] = await Promise.all([
    getDb()
      .select({
        id: photos.id,
        position: photos.position,
        uploadedByUserId: photos.uploadedByUserId,
        uploaderName: user.name,
        uploaderEmail: user.email,
      })
      .from(photos)
      .innerJoin(user, eq(user.id, photos.uploadedByUserId))
      .where(and(eq(photos.homeId, row.id), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`))
      .orderBy(asc(photos.position)),
    readHomeCollaboration({
      searchId,
      homeId: row.id,
      actorUserId: access.userId,
      role: access.role,
    }),
    readHomeOffers(row.id, searchId, access.role),
    readRenderBrief(searchId),
    loadAdded(searchId, row.savedByUserId, row.createdAt),
    readCriteria(searchId),
    listingDisplayOff(),
  ]);
  const { facts, traits, hidden } = maskListingFacts(row, mapHomeFacts(row), storedTraits(row.traitFacts), displayOff);
  const home: HomeDetail = {
    id: row.id,
    searchId: row.searchId,
    source: row.source as Source,
    sourceListingId: row.sourceListingId,
    sourceUrl: row.sourceUrl,
    canonicalUrl: row.canonicalUrl,
    displayHost: displayHostFor(row.source as Source, row.canonicalUrl),
    imageUrl: listingImageUrl(row, displayOff),
    listingPhotoUrls: listingPhotoUrls(row, displayOff),
    facts,
    hiddenFacts: hidden,
    jurisdictions: currentJurisdictions(row),
    traits,
    provenance: userProvenance(row.fieldProvenance),
    attribution: null,
    added,
    photos: photoRows.map((photo) => ({
      id: photo.id,
      url: photoUrl(photo.id),
      position: photo.position,
      canDelete: canDeletePhoto(access.role, access.userId, photo.uploadedByUserId),
      addedBy: personName({ name: photo.uploaderName, email: photo.uploaderEmail }),
      mine: photo.uploadedByUserId === access.userId,
    })),
    match: scoreHome(rules, facts),
    brief: scoreBrief(effectiveBrief(savedBrief), { ...facts, traits }),
    ...collaboration,
    offerIntent: offers.offerIntent,
    offerHistory: offers.offerHistory,
    can: canFor(access.role, offers.openStatus),
  };
  return { ok: true as const, home };
}

export async function listHomes(actorUserId: string | null, searchId: string, filters?: HomeListFilters) {
  const access = await requireRenderMember(actorUserId, searchId);
  if (!access.ok) return access;
  const normalized = normalizeFilters(filters);
  if (!normalized.ok) return normalized;
  const rows = await getDb()
    .select()
    .from(homes)
    .where(and(eq(homes.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`))
    .orderBy(desc(homes.createdAt));
  const ids = rows.map((row) => row.id);
  const displayOff = await listingDisplayOff();
  // Window aggregates retain totals and the cover while limiting payloads to visible card slots.
  const ranked = getDb().select({
    id: photos.id, homeId: photos.homeId, position: photos.position, uploadedByUserId: photos.uploadedByUserId,
    total: sql<number>`count(*) over (partition by ${photos.homeId})`.mapWith(Number).as("total"),
    rank: sql<number>`row_number() over (partition by ${photos.homeId} order by ${photos.position})`.as("rank"),
  }).from(photos).where(and(inArray(photos.homeId, ids), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`)).as("ranked_photos");
  const slots = sql`case ${ranked.homeId} ${sql.join(rows.map(row => {
    const room = Math.max(1, cardPhotoCap - listingPhotos({ imageUrl: listingImageUrl(row, displayOff), listingPhotoUrls: listingPhotoUrls(row, displayOff) }).length);
    return sql`when ${row.id}::uuid then ${room}`;
  }), sql` `)} else 1 end`;
  const canRemoveHomes = access.role === "buyer" || access.role === "partner";
  const showWaiting = access.role !== "family";
  const [photoRows, offerRows, rules, savedBrief, votesByHome, commentCounts] = await Promise.all([
    ids.length ? getDb().select().from(ranked).where(sql`${ranked.rank} <= ${slots}`).orderBy(asc(ranked.position)) : [],
    showWaiting && ids.length ? getDb().select({
      homeId: offerIntents.homeId,
      waiting: sql<boolean>`bool_or(${offerIntents.status} = 'sent')`,
      blocked: sql<boolean>`bool_or(${offerIntents.status} in ('sent', 'acknowledged', 'withdrawn'))`,
    }).from(offerIntents).where(and(inArray(offerIntents.homeId, ids), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`)).groupBy(offerIntents.homeId) : [],
    readCriteria(searchId), readRenderBrief(searchId), readListVotes(searchId, ids, access.userId), readCommentCounts(ids),
  ]);
  const uploadsByHome = new Map<string, (typeof photoRows)[number][]>();
  for (const photo of photoRows) {
    const list = uploadsByHome.get(photo.homeId) ?? [];
    list.push(photo);
    uploadsByHome.set(photo.homeId, list);
  }
  const waiting = new Set(offerRows.filter(row => row.waiting).map(row => row.homeId));
  const blocked = new Set(offerRows.filter(row => row.blocked).map(row => row.homeId));
  const brief = effectiveBrief(savedBrief);
  const chosen = normalized.filters;
  const personIds = [...rows.map(row => row.savedByUserId), ...photoRows.map(photo => photo.uploadedByUserId)];
  const { people, members: memberByUser } = await readRenderPeople(searchId, personIds);
  const savers: HomeSaver[] = [];
  const seenSavers = new Set<string>();
  for (const row of rows) {
    if (seenSavers.has(row.savedByUserId)) continue;
    seenSavers.add(row.savedByUserId);
    const person = people.get(row.savedByUserId);
    const membership = memberByUser.get(row.savedByUserId);
    savers.push({
      userId: row.savedByUserId,
      name: person ? personName(person) : "Former member",
      formerMember: !membership || membership.removedAt != null,
    });
  }
  const list: HomeListItem[] = [];
  for (const row of rows) {
    const { facts, traits, hidden } = maskListingFacts(row, mapHomeFacts(row), storedTraits(row.traitFacts), displayOff);
    const scored = scoreHome(rules, facts);
    const briefHome = { ...facts, traits };
    // The fit meter, the miss line, and the piles score the brief on screen, the starter until Save
    // brief (docs/specs/decision-room.md), as the home page does.
    const briefScore = scoreBrief(brief, briefHome);
    const fit = briefFit(briefScore);
    const firstMiss = fit ? briefScore.rules.find((rule) => rule.kind === "required" && rule.result === "fail") : null;
    const voteInfo = votesByHome.get(row.id);
    const vote = voteInfo?.myVote ?? null;
    const person = people.get(row.savedByUserId);
    const membership = memberByUser.get(row.savedByUserId);
    const gallery = listingPhotoUrls(row, displayOff);
    const imageUrl = listingImageUrl(row, displayOff);
    // The card shows 12 photos, listing photos first, so only the uploads that fit are sent.
    const uploads = uploadsByHome.get(row.id) ?? [];
    const room = Math.max(0, cardPhotoCap - listingPhotos({ imageUrl, listingPhotoUrls: gallery }).length);
    const uploadedPhotos = uploads.slice(0, room).map((photo) => {
      const uploader = people.get(photo.uploadedByUserId);
      return {
        id: photo.id,
        url: photoUrl(photo.id),
        addedBy: uploader ? personName(uploader) : "Former member",
        mine: photo.uploadedByUserId === access.userId,
      };
    });
    const item = {
      id: row.id,
      city: row.city,
      state: row.state,
      addressLine: row.addressLine,
      zip: row.zip,
      priceCents: facts.priceCents ?? null,
      // A listing price hidden while its site's display is off (RLT-82a-2c), not one nobody entered.
      priceHidden: hidden.includes("priceCents"),
      beds: facts.beds ?? null,
      baths: facts.baths ?? null,
      sqft: facts.sqft,
      lotSqft: facts.lotSqft ?? null,
      status: facts.status,
      source: row.source as Source,
      canonicalUrl: row.canonicalUrl,
      displayHost: displayHostFor(row.source as Source, row.canonicalUrl),
      imageUrl,
      listingPhotoUrls: gallery.slice(0, cardPhotoCap),
      listingPhotoCount: gallery.length,
      missingListingPhotos: row.listingPhotoUrls == null && readSources.includes(row.source),
      uploadedPhotos,
      uploadedPhotoCount: uploads[0]?.total ?? 0,
      coverPhotoUrl: uploads[0] ? photoUrl(uploads[0].id) : null,
      matchOverall: scored.overall,
      firstFailLabel: scored.firstFailLabel,
      pile: briefScore.pile,
      fitLabel: briefScore.fitLabel,
      bonusLabel: briefScore.bonusLabel,
      briefFailLabel: briefScore.firstFailLabel,
      briefFailLabels: briefScore.rules
        .filter((rule) => rule.kind === "required" && rule.result === "fail")
        .map((rule) => rule.label),
      tally: voteInfo?.tally ?? { yes: 0, maybe: 0, no: 0, unvoted: 0 },
      myVote: vote,
      voters: voteInfo?.voters ?? [],
      fit,
      missLabel: firstMiss ? missSentence(brief, firstMiss, briefHome) : null,
      commentCount: commentCounts.get(row.id) ?? 0,
      waitingOnRealtor: showWaiting && waiting.has(row.id),
      canRemove: canRemoveHomes && !blocked.has(row.id),
      addedByUserId: row.savedByUserId,
      addedByName: person ? personName(person) : "Former member",
      formerMember: !membership || membership.removedAt != null,
      createdAt: row.createdAt.toISOString(),
      propertyType: facts.propertyType,
    };
    if (!matchesHomeFilters(item, chosen)) continue;
    list.push(item);
  }
  return { ok: true as const, homes: list, briefActive: true, savers };
}
