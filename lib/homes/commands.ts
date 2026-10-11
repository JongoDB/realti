import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { requireMember, type Role } from "../authz";
import { readCriteria, scoreHome } from "../criteria/commands";
import type { OverallMatch } from "../criteria/evaluate";
import { getDb } from "../db/client";
import { homes, memberships, photoUploads, photos } from "../db/schema";
import { displayHostFor, parseListingUrl, type Source } from "../listings/parse-url";
import { logEvent } from "../log";
import { getBlobStore } from "../photos/blob-store";
import { mapHomeFacts, userProvenance } from "./dto";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const homeCap = 200;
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
  source_url?: unknown;
  canonical_url?: unknown;
  source?: unknown;
  source_listing_id?: unknown;
};

type HomeRow = typeof homes.$inferSelect;

export type HomeDetail = {
  id: string;
  searchId: string;
  source: Source;
  sourceListingId: string | null;
  sourceUrl: string;
  canonicalUrl: string;
  displayHost: string;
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
  provenance: Record<string, "user">;
  attribution: null;
  photos: { id: string; url: string; position: number; canDelete: boolean }[];
  match: {
    overall: OverallMatch;
    criteria: {
      criterionId: string;
      label: string;
      polarity: "must_have" | "must_not";
      result: "pass" | "fail" | "unknown";
    }[];
  };
  tally: { yes: number; maybe: number; no: number; unvoted: number };
  votes: [];
  myVote: null;
  comments: [];
  offerIntent: null;
  offerHistory: [];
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
  householdNotes?: [];
};

export type HomeListItem = {
  id: string;
  city: string | null;
  state: string | null;
  addressLine: string | null;
  priceCents: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  status: string | null;
  source: Source;
  canonicalUrl: string;
  displayHost: string;
  coverPhotoUrl: string | null;
  matchOverall: OverallMatch;
  firstFailLabel: string | null;
  myVote: "yes" | "maybe" | "no" | null;
  waitingOnRealtor: boolean;
};

export type HomeListFilters = {
  match?: string;
  myVote?: string;
  status?: string;
  minBeds?: number;
  maxPriceCents?: number;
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

function pgCode(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  const record = error as { code?: unknown; cause?: unknown; message?: unknown };
  if (typeof record.code === "string" && /^[0-9]{5}$/.test(record.code)) return record.code;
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
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const normalized = normalizeFact(key, input[key]);
    if (!normalized.ok) return { ok: false as const, code: "validation" as const };
    if (mode === "insert" && normalized.value == null) continue;
    values[key] = normalized.value;
  }
  return { ok: true as const, values };
}

function applyFacts(provenance: Record<string, "user">, values: Partial<Record<FactKey, FactValue>>) {
  const next = { ...provenance };
  const columns: Partial<Record<FactColumn, FactValue>> = {};
  for (const [key, value] of Object.entries(values) as [FactKey, FactValue][]) {
    const column = columnFor(key);
    columns[column] = value;
    if (value == null) delete next[column];
    else next[column] = "user";
  }
  return { provenance: next, columns };
}

function factsOf(row: HomeRow): HomeDetail["facts"] {
  return mapHomeFacts(row);
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (typeof result === "object" && result && "rows" in result) {
    const rows = (result as { rows: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function normalizeFilters(filters?: HomeListFilters) {
  const match = filters?.match ?? "any";
  const myVote = filters?.myVote ?? "any";
  const status = filters?.status ?? "any";
  if (!matchFilters.has(match) || !voteFilters.has(myVote) || !statusFilters.has(status)) {
    return { ok: false as const, code: "validation" as const };
  }
  if (filters?.minBeds != null && (typeof filters.minBeds !== "number" || !Number.isFinite(filters.minBeds))) {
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
    },
  };
}

async function votesForActor(userId: string) {
  const votes = new Map<string, "yes" | "maybe" | "no">();
  const present = await getDb().execute(sql`select to_regclass('public.votes') as reg`);
  if (firstRow(present)?.reg == null) return votes;
  const result = await getDb().execute(sql`select home_id, vote from votes where user_id = ${userId}`);
  for (const row of rowsOf(result)) {
    const homeId = row.home_id ?? row.homeId;
    const vote = row.vote;
    if (homeId == null || (vote !== "yes" && vote !== "maybe" && vote !== "no")) continue;
    votes.set(String(homeId), vote);
  }
  return votes;
}

function canFor(role: Role): HomeDetail["can"] {
  const household = role === "buyer" || role === "partner";
  const buyer = role === "buyer";
  // No offer row yet. createOffer is the only flag that is true with nothing open.
  return {
    editFacts: household,
    deleteHome: buyer,
    vote: true,
    comment: true,
    addHouseholdNote: household,
    createOffer: buyer,
    editOffer: false,
    deleteOffer: false,
    sendOffer: false,
    withdrawOffer: false,
    acknowledgeOffer: false,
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
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
  return row ?? null;
}

async function activeMembers(searchId: string) {
  const [row] = await getDb()
    .select({ n: count() })
    .from(memberships)
    .where(and(eq(memberships.searchId, searchId), isNull(memberships.removedAt)));
  return Number(row?.n ?? 0);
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
  input: { url: string; facts?: HomeFactsInput },
): Promise<SaveResult> {
  const access = await member(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  const sourceUrl = input.url.trim();
  const parsed = parseListingUrl(sourceUrl);
  if (!parsed.ok) return parsed;
  const facts = readFacts(input.facts, "insert");
  if (!facts.ok) return facts;
  const applied = applyFacts({}, facts.values);
  const saved = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('home-cap'), hashtext(${searchId}))`);
    const existing = parsed.sourceListingId
      ? await findByListing(tx, searchId, parsed.source, parsed.sourceListingId)
      : await findByCanonical(tx, searchId, parsed.canonicalUrl);
    if (existing) return { ok: false as const, code: "duplicate_home" as const, homeId: existing };
    const [counted] = await tx.select({ n: count() }).from(homes).where(eq(homes.searchId, searchId));
    if (Number(counted?.n ?? 0) >= homeCap) return { ok: false as const, code: "home_cap" as const };
    // Hook runs before the savepoint so the winning row is still visible after rollback.
    if (beforeHomeInsert) await beforeHomeInsert(tx);
    try {
      const homeId = await tx.transaction(async (inner) => {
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
          })
          .returning({ id: homes.id });
        if (!row) throw new Error("home insert failed");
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
) {
  const access = await member(actorUserId, searchId, ["buyer", "partner"]);
  if (!access.ok) return access;
  const row = await loadHome(searchId, homeId);
  if (!row) return { ok: false as const, code: "not_found" as const };
  if (immutableKeys.some((key) => Object.prototype.hasOwnProperty.call(patch, key))) {
    return { ok: false as const, code: "validation" as const };
  }
  const facts = readFacts(patch, "patch");
  if (!facts.ok) return facts;
  const applied = applyFacts(userProvenance(row.fieldProvenance), facts.values);
  try {
    await getDb()
      .update(homes)
      .set({
        updatedAt: new Date(),
        fieldProvenance: applied.provenance,
        addressLine: Object.prototype.hasOwnProperty.call(applied.columns, "address_line")
          ? (applied.columns.address_line as string | null)
          : row.addressLine,
        city: Object.prototype.hasOwnProperty.call(applied.columns, "city")
          ? (applied.columns.city as string | null)
          : row.city,
        state: Object.prototype.hasOwnProperty.call(applied.columns, "state")
          ? (applied.columns.state as string | null)
          : row.state,
        zip: Object.prototype.hasOwnProperty.call(applied.columns, "zip") ? (applied.columns.zip as string | null) : row.zip,
        priceCents: Object.prototype.hasOwnProperty.call(applied.columns, "price_cents")
          ? (applied.columns.price_cents as number | null)
          : row.priceCents,
        beds: Object.prototype.hasOwnProperty.call(applied.columns, "beds")
          ? (applied.columns.beds as number | null)
          : row.beds,
        baths: Object.prototype.hasOwnProperty.call(applied.columns, "baths")
          ? (applied.columns.baths as number | null)
          : row.baths,
        sqft: Object.prototype.hasOwnProperty.call(applied.columns, "sqft")
          ? (applied.columns.sqft as number | null)
          : row.sqft,
        lotSqft: Object.prototype.hasOwnProperty.call(applied.columns, "lot_sqft")
          ? (applied.columns.lot_sqft as number | null)
          : row.lotSqft,
        hoaMonthlyCents: Object.prototype.hasOwnProperty.call(applied.columns, "hoa_monthly_cents")
          ? (applied.columns.hoa_monthly_cents as number | null)
          : row.hoaMonthlyCents,
        taxAnnualCents: Object.prototype.hasOwnProperty.call(applied.columns, "tax_annual_cents")
          ? (applied.columns.tax_annual_cents as number | null)
          : row.taxAnnualCents,
        yearBuilt: Object.prototype.hasOwnProperty.call(applied.columns, "year_built")
          ? (applied.columns.year_built as number | null)
          : row.yearBuilt,
        daysOnMarket: Object.prototype.hasOwnProperty.call(applied.columns, "days_on_market")
          ? (applied.columns.days_on_market as number | null)
          : row.daysOnMarket,
        propertyType: Object.prototype.hasOwnProperty.call(applied.columns, "property_type")
          ? (applied.columns.property_type as string | null)
          : row.propertyType,
        status: Object.prototype.hasOwnProperty.call(applied.columns, "status")
          ? (applied.columns.status as string | null)
          : row.status,
        parkingSpaces: Object.prototype.hasOwnProperty.call(applied.columns, "parking_spaces")
          ? (applied.columns.parking_spaces as number | null)
          : row.parkingSpaces,
        garage: Object.prototype.hasOwnProperty.call(applied.columns, "garage")
          ? (applied.columns.garage as boolean | null)
          : row.garage,
        summary: Object.prototype.hasOwnProperty.call(applied.columns, "summary")
          ? (applied.columns.summary as string | null)
          : row.summary,
      })
      .where(eq(homes.id, row.id));
  } catch (error) {
    if (pgCode(error) === "23514") return { ok: false as const, code: "validation" as const };
    throw error;
  }
  logEvent({ msg: "home updated", event: "home.updated", userId: access.userId, searchId, homeId: row.id });
  return { ok: true as const, homeId: row.id };
}

export async function deleteHome(actorUserId: string | null, searchId: string, homeId: string) {
  const access = await member(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  const removed = await getDb().transaction(async (tx) => {
    if (!uuidPattern.test(homeId)) return { ok: false as const, code: "not_found" as const };
    const [row] = await tx
      .select({ id: homes.id })
      .from(homes)
      .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
    if (!row) return { ok: false as const, code: "not_found" as const };
    const present = await tx.execute(sql`select to_regclass('public.offer_intents') as reg`);
    // Later migrations add offer intents. A missing relation is not history.
    if (firstRow(present)?.reg != null) {
      const history = await tx.execute(sql`
        select 1 as n from offer_intents
        where home_id = ${homeId}::uuid
          and status in ('sent', 'acknowledged', 'withdrawn')
        limit 1
      `);
      if (firstRow(history)) return { ok: false as const, code: "offer_history_exists" as const };
    }
    const photoKeys = await tx.select({ storageKey: photos.storageKey }).from(photos).where(eq(photos.homeId, homeId));
    const uploadKeys = await tx
      .select({ storageKey: photoUploads.storageKey })
      .from(photoUploads)
      .where(eq(photoUploads.homeId, homeId));
    await tx.delete(homes).where(eq(homes.id, homeId));
    return {
      ok: true as const,
      homeId,
      keys: [...photoKeys, ...uploadKeys].map((item) => item.storageKey),
    };
  });
  if (!removed.ok) return removed;
  for (const key of removed.keys) {
    try {
      await getBlobStore().delete(key);
    } catch {
      // The home is already gone. A blob failure must not put it back.
      logEvent({ level: "error", msg: "blob delete failed", event: "blob.failed", searchId, homeId });
    }
  }
  logEvent({ msg: "home deleted", event: "home.deleted", userId: access.userId, searchId, homeId });
  return { ok: true as const, homeId };
}

export async function getHome(actorUserId: string | null, searchId: string, homeId: string) {
  const access = await member(actorUserId, searchId);
  if (!access.ok) return access;
  const row = await loadHome(searchId, homeId);
  if (!row) return { ok: false as const, code: "not_found" as const };
  const photoRows = await getDb()
    .select()
    .from(photos)
    .where(eq(photos.homeId, row.id))
    .orderBy(asc(photos.position));
  const unvoted = await activeMembers(searchId);
  const home: HomeDetail = {
    id: row.id,
    searchId: row.searchId,
    source: row.source as Source,
    sourceListingId: row.sourceListingId,
    sourceUrl: row.sourceUrl,
    canonicalUrl: row.canonicalUrl,
    displayHost: displayHostFor(row.source as Source, row.canonicalUrl),
    facts: factsOf(row),
    provenance: userProvenance(row.fieldProvenance),
    attribution: null,
    photos: photoRows.map((photo) => ({
      id: photo.id,
      url: photoUrl(photo.id),
      position: photo.position,
      canDelete: canDeletePhoto(access.role, access.userId, photo.uploadedByUserId),
    })),
    match: scoreHome(await readCriteria(searchId), factsOf(row)),
    tally: { yes: 0, maybe: 0, no: 0, unvoted },
    votes: [],
    myVote: null,
    comments: [],
    offerIntent: null,
    offerHistory: [],
    can: canFor(access.role),
  };
  if (access.role !== "realtor") home.householdNotes = [];
  return { ok: true as const, home };
}

export async function listHomes(actorUserId: string | null, searchId: string, filters?: HomeListFilters) {
  const access = await member(actorUserId, searchId);
  if (!access.ok) return access;
  const normalized = normalizeFilters(filters);
  if (!normalized.ok) return normalized;
  const rows = await getDb()
    .select()
    .from(homes)
    .where(eq(homes.searchId, searchId))
    .orderBy(desc(homes.createdAt));
  const ids = rows.map((row) => row.id);
  const photoRows =
    ids.length === 0
      ? []
      : await getDb()
          .select()
          .from(photos)
          .where(inArray(photos.homeId, ids))
          .orderBy(asc(photos.position));
  const cover = new Map<string, string>();
  for (const photo of photoRows) {
    if (!cover.has(photo.homeId)) cover.set(photo.homeId, photoUrl(photo.id));
  }
  const rules = await readCriteria(searchId);
  const votes = await votesForActor(access.userId);
  const chosen = normalized.filters;
  const list: HomeListItem[] = [];
  for (const row of rows) {
    const facts = factsOf(row);
    const scored = scoreHome(rules, facts);
    const vote = votes.get(row.id) ?? null;
    if (chosen.match !== "any" && scored.overall !== chosen.match) continue;
    if (chosen.myVote === "unvoted" && vote) continue;
    if (chosen.myVote !== "any" && chosen.myVote !== "unvoted" && vote !== chosen.myVote) continue;
    if (chosen.status === "not_entered" && row.status != null) continue;
    if (chosen.status !== "any" && chosen.status !== "not_entered" && row.status !== chosen.status) continue;
    if (chosen.minBeds != null && (facts.beds == null || facts.beds < chosen.minBeds)) continue;
    if (chosen.maxPriceCents != null && (facts.priceCents == null || facts.priceCents > chosen.maxPriceCents)) continue;
    list.push({
      id: row.id,
      city: row.city,
      state: row.state,
      addressLine: row.addressLine,
      priceCents: facts.priceCents ?? null,
      beds: facts.beds ?? null,
      baths: facts.baths ?? null,
      sqft: row.sqft,
      status: row.status,
      source: row.source as Source,
      canonicalUrl: row.canonicalUrl,
      displayHost: displayHostFor(row.source as Source, row.canonicalUrl),
      coverPhotoUrl: cover.get(row.id) ?? null,
      matchOverall: scored.overall,
      firstFailLabel: scored.firstFailLabel,
      myVote: vote,
      waitingOnRealtor: false,
    });
  }
  return { ok: true as const, homes: list };
}
