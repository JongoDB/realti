import { and, eq } from "drizzle-orm";
import { requireMember, type Role } from "../authz";
import { getDb } from "../db/client";
import { homes, offerIntents, user } from "../db/schema";
import { mapInt8 } from "../homes/dto";
import { shownName } from "../members";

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
  acknowledgedByDisplayName: string | null;
  withdrawnAt: string | null;
  createdAt: string;
};

export type SearchOfferView = OfferIntentView & { homeLabel: string };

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
  sentAt: Date | string | null;
  acknowledgedAt: Date | string | null;
  withdrawnAt: Date | string | null;
  createdAt: Date | string;
  ackName: string | null;
  ackEmail: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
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

function iso(value: Date | string | null) {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function activityMs(row: OfferRow) {
  let best = Number.NEGATIVE_INFINITY;
  for (const value of [row.createdAt, row.sentAt, row.acknowledgedAt, row.withdrawnAt]) {
    if (value == null) continue;
    const ms = new Date(value).getTime();
    if (Number.isFinite(ms) && ms > best) best = ms;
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
  const createdAt = iso(row.createdAt);
  if (!status || offerPriceCents == null || createdAt == null) return null;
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
    sentAt: iso(row.sentAt),
    acknowledgedAt: iso(row.acknowledgedAt),
    acknowledgedByDisplayName: row.ackEmail ? shownName(row.ackName, row.ackEmail) : null,
    withdrawnAt: iso(row.withdrawnAt),
    createdAt,
  };
}

function visibleTo(role: Role, status: OfferStatus) {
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
  ackName: user.name,
  ackEmail: user.email,
};

export async function readHomeOffers(homeId: string, searchId: string, role: Role) {
  const rows = await getDb()
    .select(offerColumns)
    .from(offerIntents)
    .leftJoin(user, eq(user.id, offerIntents.acknowledgedByUserId))
    .where(and(eq(offerIntents.homeId, homeId), eq(offerIntents.searchId, searchId)));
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
      homeSearchId: homes.searchId,
    })
    .from(offerIntents)
    .innerJoin(homes, eq(homes.id, offerIntents.homeId))
    .leftJoin(user, eq(user.id, offerIntents.acknowledgedByUserId))
    .where(and(eq(offerIntents.searchId, searchId), eq(homes.searchId, searchId)));
  const offers = rows
    .flatMap((row) => {
      const offer = mapOffer(row);
      if (!offer || !visibleTo(access.role, offer.status)) return [];
      return [{ row, offer, homeLabel: offerHomeLabel(row) }];
    })
    .sort((a, b) => byActivity(a.row, b.row))
    .map((item) => ({ ...item.offer, homeLabel: item.homeLabel }));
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
