import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { requireMember, type Role } from "../authz";
import { getDb } from "../db/client";
import { homes, offerIntents, photos, user } from "../db/schema";
import { listingImageUrl, mapInt8, userProvenance } from "../homes/dto";
import { listingDisplayOff } from "../listings/site-controls";
import type { Source } from "../listings/parse-url";
import { personName } from "../names";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OfferStatus = "draft" | "sent" | "acknowledged" | "withdrawn";

export type OfferIntentView = {
  id: string;
  homeId: string;
  status: OfferStatus;
  offerPriceCents: number;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string | null;
  note: string | null;
  ackNote: string | null;
  sentAt: string | null;
  acknowledgedAt: string | null;
  // Who confirmed: their id, to tell the realtor their own confirm, and their personName.
  acknowledgedByUserId: string | null;
  acknowledgedByDisplayName: string | null;
  withdrawnAt: string | null;
  createdAt: string;
};

// The Offers screen's card also shows the home: its list price and its picture
// (docs/specs/ui-overhaul.md § Offers).
export type SearchOfferView = OfferIntentView & {
  homeLabel: string;
  listPriceCents: number | null;
  // A listing-origin list price hidden by its site's display switch (RLT-82a-2c): "Not on file".
  listPriceHidden: boolean;
  imageUrl: string | null;
  coverPhotoUrl: string | null;
  source: Source;
};

type OfferRow = {
  id: string;
  homeId: string;
  searchId: string;
  status: string;
  offerPriceCents: string | number | bigint | null;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string | null;
  note: string | null;
  ackNote: string | null;
  sentAt: Date | null;
  acknowledgedAt: Date | null;
  withdrawnAt: Date | null;
  createdAt: Date;
  ackUserId: string | null;
  ackName: string | null;
  ackEmail: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  listPriceCents?: string | number | bigint | null;
  imageUrl?: string | null;
  source?: string;
};

export function offerHomeLabel(home: {
  addressLine: string | null;
  city: string | null;
  state: string | null;
}) {
  const address = home.addressLine?.trim() ?? "";
  if (address.length > 0) return address;
  const parts = [home.city, home.state].filter((part): part is string => part != null);
  if (parts.length === 0) return "a saved home";
  return parts.join(", ");
}

function offerStatus(value: string): OfferStatus | null {
  if (value === "draft" || value === "sent" || value === "acknowledged" || value === "withdrawn") return value;
  return null;
}

function activityMs(row: OfferRow) {
  let best = Number.NEGATIVE_INFINITY;
  for (const value of [row.createdAt, row.sentAt, row.acknowledgedAt, row.withdrawnAt]) {
    if (value == null) continue;
    const ms = value.getTime();
    if (ms > best) best = ms;
  }
  return best;
}

function byActivity(a: OfferRow, b: OfferRow) {
  const diff = activityMs(b) - activityMs(a);
  if (diff !== 0) return diff;
  return b.id.localeCompare(a.id);
}

function mapOffer(row: OfferRow): OfferIntentView | null {
  const status = offerStatus(row.status);
  const offerPriceCents = mapInt8(row.offerPriceCents);
  if (!status || offerPriceCents == null) return null;
  return {
    id: row.id,
    homeId: row.homeId,
    status,
    offerPriceCents,
    inspection: row.inspection,
    financing: row.financing,
    appraisal: row.appraisal,
    saleOfCurrentHome: row.saleOfCurrentHome,
    contingencyOther: row.contingencyOther,
    note: row.note,
    ackNote: row.ackNote,
    sentAt: row.sentAt?.toISOString() ?? null,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByUserId: row.ackEmail ? row.ackUserId : null,
    acknowledgedByDisplayName: row.ackEmail ? personName({ name: row.ackName, email: row.ackEmail }) : null,
    withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function visibleTo(role: Role, status: OfferStatus) {
  if (role === "family") return false;
  return !(status === "draft" && role === "realtor");
}

const offerColumns = {
  id: offerIntents.id,
  homeId: offerIntents.homeId,
  searchId: offerIntents.searchId,
  status: offerIntents.status,
  offerPriceCents: offerIntents.offerPriceCents,
  inspection: offerIntents.inspection,
  financing: offerIntents.financing,
  appraisal: offerIntents.appraisal,
  saleOfCurrentHome: offerIntents.saleOfCurrentHome,
  contingencyOther: offerIntents.contingencyOther,
  note: offerIntents.note,
  ackNote: offerIntents.ackNote,
  sentAt: offerIntents.sentAt,
  acknowledgedAt: offerIntents.acknowledgedAt,
  withdrawnAt: offerIntents.withdrawnAt,
  createdAt: offerIntents.createdAt,
  ackUserId: offerIntents.acknowledgedByUserId,
  ackName: user.name,
  ackEmail: user.email,
};

export async function readHomeOffers(homeId: string, searchId: string, role: Role) {
  const rows = await getDb()
    .select(offerColumns)
    .from(offerIntents)
    .leftJoin(user, eq(user.id, offerIntents.acknowledgedByUserId))
    .where(and(eq(offerIntents.homeId, homeId), eq(offerIntents.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
  const mapped = rows.flatMap((row) => {
    const offer = mapOffer(row);
    return offer ? [{ row, offer }] : [];
  });
  const open = mapped.find(
    (item) => item.offer.status === "draft" || item.offer.status === "sent" || item.offer.status === "acknowledged",
  );
  const openVisible = open && visibleTo(role, open.offer.status) ? open.offer : null;
  const seen = openVisible?.status;
  const openStatus = seen === "draft" || seen === "sent" || seen === "acknowledged" ? seen : null;
  const offerHistory = mapped
    .filter((item) => visibleTo(role, item.offer.status))
    .sort((a, b) => byActivity(a.row, b.row))
    .map((item) => item.offer);
  return {
    offerIntent: openVisible,
    offerHistory,
    openStatus,
  };
}

export async function listSearchOffers(
  actorUserId: string | null,
  searchId: string,
): Promise<{ ok: true; offers: SearchOfferView[] } | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" }> {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  const rows = await getDb()
    .select({
      ...offerColumns,
      addressLine: homes.addressLine,
      city: homes.city,
      state: homes.state,
      listPriceCents: homes.priceCents,
      imageUrl: homes.imageUrl,
      source: homes.source,
      fieldProvenance: homes.fieldProvenance,
    })
    .from(offerIntents)
    .innerJoin(homes, eq(homes.id, offerIntents.homeId))
    .leftJoin(user, eq(user.id, offerIntents.acknowledgedByUserId))
    .where(and(eq(offerIntents.searchId, searchId), eq(homes.searchId, searchId)));
  const visible = rows.flatMap((row) => {
    const offer = mapOffer(row);
    if (!offer || !visibleTo(access.role, offer.status)) return [];
    return [{ row, offer }];
  });
  const homeIds = [...new Set(visible.map((item) => item.offer.homeId))];
  const displayOff = await listingDisplayOff();
  // The first uploaded photo is the cover, as on the homes list.
  const photoRows =
    homeIds.length === 0
      ? []
      : await getDb()
          .select({ id: photos.id, homeId: photos.homeId })
          .from(photos)
          .where(inArray(photos.homeId, homeIds))
          .orderBy(asc(photos.position));
  const cover = new Map<string, string>();
  for (const photo of photoRows) {
    if (!cover.has(photo.homeId)) cover.set(photo.homeId, `/api/photos/${photo.id}`);
  }
  const offers = visible
    .sort((a, b) => byActivity(a.row, b.row))
    .map(({ row, offer }) => {
      const source = (row.source ?? "other") as Source;
      const listPrice = mapInt8(row.listPriceCents ?? null);
      const listPriceHidden = listPrice != null && displayOff.has(source) && userProvenance(row.fieldProvenance).price_cents === "listing";
      return {
        ...offer,
        homeLabel: offerHomeLabel(row),
        // A listing-origin price is hidden while its site's display is off (RLT-82a-2b).
        listPriceCents: listPriceHidden ? null : listPrice,
        listPriceHidden,
        imageUrl: listingImageUrl({ source, imageUrl: row.imageUrl ?? null }, displayOff),
        coverPhotoUrl: cover.get(offer.homeId) ?? null,
        source,
      };
    });
  return { ok: true, offers };
}

export async function getOfferIntent(actorUserId: string | null, searchId: string, offerIntentId: string) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  if (!uuidPattern.test(searchId) || !uuidPattern.test(offerIntentId)) {
    return { ok: false as const, code: "not_found" as const };
  }
  const [row] = await getDb()
    .select(offerColumns)
    .from(offerIntents)
    .leftJoin(user, eq(user.id, offerIntents.acknowledgedByUserId))
    .where(eq(offerIntents.id, offerIntentId));
  if (!row) return { ok: false as const, code: "not_found" as const };
  const [home] = await getDb()
    .select({ searchId: homes.searchId })
    .from(homes)
    .where(eq(homes.id, row.homeId));
  if (!home || home.searchId !== searchId || row.searchId !== home.searchId) {
    return { ok: false as const, code: "not_found" as const };
  }
  const access = await requireMember(actorUserId, home.searchId);
  if (!access.ok) return access;
  const offer = mapOffer(row);
  if (!offer || !visibleTo(access.role, offer.status)) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, offer };
}
