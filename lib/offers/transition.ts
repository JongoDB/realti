import { withMailReservation } from "../email/meter";
import { lockSearchFence, searchAvailable } from "../data-rights/guards";
import { getEnv } from "../env-runtime";
import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { requireMember, type Role } from "../authz";
import { buyerWithdrewRequest, offerAcknowledgedEmail } from "../copy";
import { getDb } from "../db/client";
import { homes, memberships, offerIntentEvents, offerIntents, searches, user } from "../db/schema";
import { getMailTransport } from "../email/mailer";
import { logEvent } from "../log";
import { offerHomeLabel } from "./read";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxMoney = 10_000_000_000;
const openStatuses = ["draft", "sent", "acknowledged"] as const;
const buyerActions = new Set(["create", "update", "delete", "send", "withdraw"]);

export type OfferAction = "create" | "update" | "delete" | "send" | "acknowledge" | "withdraw";

export type OfferPayload = {
  offerPriceCents?: number;
  inspection?: boolean;
  financing?: boolean;
  appraisal?: boolean;
  saleOfCurrentHome?: boolean;
  contingencyOther?: string | null;
  note?: string | null;
  ackNote?: string | null;
  searchId?: string;
};

export type OfferActionResult =
  | {
      ok: true;
      offerIntentId: string | null;
      status: "draft" | "sent" | "acknowledged" | "withdrawn" | null;
      emailDelivered: boolean;
    }
  | {
      ok: false;
      code:
        | "unauthenticated"
        | "not_found"
        | "forbidden"
        | "validation"
        | "offer_open_exists"
        | "immutable"
        | "illegal_transition";
    };

type OfferWriteTx = { execute: (query: SQL) => Promise<unknown> };

type Terms = {
  offerPriceCents: number;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string | null;
  note: string | null;
};

type MailKind = "send" | "withdraw" | "acknowledge";

let beforeOfferWrite: ((tx: OfferWriteTx) => Promise<void>) | null = null;

export function setBeforeOfferWriteForTests(hook: ((tx: OfferWriteTx) => Promise<void>) | null) {
  beforeOfferWrite = hook;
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

function fail(code: "not_found" | "forbidden", userId: string, searchId: string, homeId: string): OfferActionResult {
  logEvent({
    msg: "offer denied",
    event: "authz.denied",
    code,
    userId,
    searchId,
    homeId,
  });
  return { ok: false, code };
}

function optionalText(
  value: unknown,
  max: number,
): { ok: true; value: string | null } | { ok: false; code: "validation" } {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, code: "validation" };
  const text = value.trim();
  if (!text) return { ok: true, value: null };
  if (text.length > max) return { ok: false, code: "validation" };
  return { ok: true, value: text };
}

function readBool(value: unknown): boolean | null {
  if (value == null) return false;
  if (typeof value === "boolean") return value;
  return null;
}

function readTerms(payload: OfferPayload | undefined): { ok: true; terms: Terms } | { ok: false; code: "validation" } {
  const price = payload?.offerPriceCents;
  if (typeof price !== "number" || !Number.isInteger(price) || price < 1 || price > maxMoney) {
    return { ok: false, code: "validation" };
  }
  const inspection = readBool(payload?.inspection);
  const financing = readBool(payload?.financing);
  const appraisal = readBool(payload?.appraisal);
  const saleOfCurrentHome = readBool(payload?.saleOfCurrentHome);
  if (inspection == null || financing == null || appraisal == null || saleOfCurrentHome == null) {
    return { ok: false, code: "validation" };
  }
  const contingencyOther = optionalText(payload?.contingencyOther, 500);
  const note = optionalText(payload?.note, 2000);
  if (!contingencyOther.ok || !note.ok) return { ok: false, code: "validation" };
  return {
    ok: true,
    terms: {
      offerPriceCents: price,
      inspection,
      financing,
      appraisal,
      saleOfCurrentHome,
      contingencyOther: contingencyOther.value,
      note: note.value,
    },
  };
}

function appOrigin() {
  return (getEnv().BETTER_AUTH_URL).replace(/\/$/, "");
}

function oneLine(value: string) {
  return value.replace(/[\r\n]+/g, " ");
}

function priceText(cents: number) {
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  const dollars = fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
  return `$${dollars} (${cents} cents)`;
}

function mailFor(input: {
  kind: MailKind;
  searchName: string;
  label: string;
  priceCents: number;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string | null;
  note: string | null;
  ackNote: string | null;
  link: string;
}) {
  const lines = [input.searchName, input.label];
  if (input.kind !== "acknowledge") {
    lines.push(priceText(input.priceCents));
    if (input.inspection) lines.push("Inspection");
    if (input.financing) lines.push("Financing");
    if (input.appraisal) lines.push("Appraisal");
    if (input.saleOfCurrentHome) lines.push("Sale of current home");
    if (input.contingencyOther) lines.push(input.contingencyOther);
    if (input.note) lines.push(input.note);
  }
  if (input.kind === "withdraw") lines.push(buyerWithdrewRequest);
  if (input.kind === "acknowledge") {
    lines.push(offerAcknowledgedEmail);
    if (input.ackNote) lines.push(input.ackNote);
  }
  lines.push(input.link);
  const subject =
    input.kind === "withdraw"
      ? `Offer request withdrawn: ${oneLine(input.label)}`
      : input.kind === "acknowledge"
        ? `Offer request acknowledged: ${oneLine(input.label)}`
        : `Offer request: ${oneLine(input.label)}`;
  return { subject, text: lines.join("\n") };
}

type DbTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function emailsFor(tx: DbTx, searchId: string, roles: readonly Role[]) {
  const rows = await tx
    .select({ email: user.email })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.searchId, searchId), isNull(memberships.removedAt), inArray(memberships.role, [...roles])));
  return rows.map((row) => row.email);
}

async function deliver(
  actorUserId: string,
  searchId: string,
  homeId: string,
  offerIntentId: string,
  status: "sent" | "acknowledged" | "withdrawn",
  recipients: string[],
  mail: { subject: string; text: string },
): Promise<OfferActionResult> {
  const event = status === "sent" ? "offer.sent" : status === "acknowledged" ? "offer.acknowledged" : "offer.withdrawn";
  logEvent({
    msg: status,
    event,
    userId: actorUserId,
    searchId,
    homeId,
    offerIntentId,
    code: status,
  });
  let emailDelivered = true;
  for (const to of recipients) {
    try {
      if (!await searchAvailable(getDb(), searchId)) { emailDelivered = false; break; }
      const delivered = await withMailReservation(to, "offer", getMailTransport(), async send => {
        if (!await getDb().transaction(tx => lockSearchFence(tx, actorUserId, searchId))) return false;
        await send({ kind: "offer", to, subject: mail.subject, text: mail.text });
        return true;
      });
      if (!delivered) { emailDelivered = false; break; }
    } catch (error) {
      emailDelivered = false;
      await logEvent({
        level: "error",
        msg: "offer email failed",
        error,
        event: "email.failed",
        userId: actorUserId,
        searchId,
        homeId,
        offerIntentId,
      });
    }
  }
  return { ok: true, offerIntentId, status, emailDelivered };
}

async function mismatched(tx: DbTx, homeId: string, searchId: string) {
  const [bad] = await tx
    .select({ id: offerIntents.id })
    .from(offerIntents)
    .where(and(eq(offerIntents.homeId, homeId), ne(offerIntents.searchId, searchId)))
    .limit(1);
  return bad != null;
}

async function createDraft(
  actorUserId: string,
  searchId: string,
  homeId: string,
  terms: Terms,
): Promise<OfferActionResult> {
  return getDb().transaction(async (tx) => {
    if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('offer-open'), hashtext(${homeId}))`);
    const [homeRow] = await tx.select({ searchId: homes.searchId }).from(homes).where(eq(homes.id, homeId));
    if (!homeRow || homeRow.searchId !== searchId) return { ok: false as const, code: "not_found" as const };
    if (await mismatched(tx, homeId, homeRow.searchId)) return { ok: false as const, code: "not_found" as const };
    const open = await tx
      .select({ id: offerIntents.id })
      .from(offerIntents)
      .where(and(eq(offerIntents.homeId, homeId), inArray(offerIntents.status, [...openStatuses])));
    if (open.length > 0) return { ok: false as const, code: "offer_open_exists" as const };
    // Hook runs before the savepoint so the winning row is still visible after rollback.
    if (beforeOfferWrite) await beforeOfferWrite(tx);
    try {
      return await tx.transaction(async (inner) => {
        const [row] = await inner
          .insert(offerIntents)
          .values({
            homeId,
            searchId: homeRow.searchId,
            createdByUserId: actorUserId,
            offerPriceCents: terms.offerPriceCents,
            inspection: terms.inspection,
            financing: terms.financing,
            appraisal: terms.appraisal,
            saleOfCurrentHome: terms.saleOfCurrentHome,
            contingencyOther: terms.contingencyOther,
            note: terms.note,
            status: "draft",
          })
          .returning({ id: offerIntents.id });
        if (!row) throw new Error("offer insert failed");
        await inner.insert(offerIntentEvents).values({
          offerIntentId: row.id,
          fromStatus: null,
          toStatus: "draft",
          action: "create",
          actorUserId,
        });
        return { ok: true as const, offerIntentId: row.id, status: "draft" as const, emailDelivered: true };
      });
    } catch (error) {
      if (pgCode(error) === "23505") return { ok: false as const, code: "offer_open_exists" as const };
      if (pgCode(error) === "23514") return { ok: false as const, code: "validation" as const };
      throw error;
    }
  });
}

async function loadWritable(tx: DbTx, searchId: string, homeId: string, offerIntentId: string) {
  const [homeRow] = await tx
    .select({
      searchId: homes.searchId,
      addressLine: homes.addressLine,
      city: homes.city,
      state: homes.state,
    })
    .from(homes)
    .where(eq(homes.id, homeId));
  if (!homeRow || homeRow.searchId !== searchId) return { ok: false as const, code: "not_found" as const };
  if (await mismatched(tx, homeId, homeRow.searchId)) return { ok: false as const, code: "not_found" as const };
  const [intent] = await tx
    .select({ searchId: offerIntents.searchId })
    .from(offerIntents)
    .where(eq(offerIntents.id, offerIntentId));
  if (!intent || intent.searchId !== homeRow.searchId) return { ok: false as const, code: "not_found" as const };
  const [search] = await tx.select({ name: searches.name }).from(searches).where(eq(searches.id, homeRow.searchId));
  if (!search) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, home: homeRow, searchName: search.name };
}

export async function applyOfferAction(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  action: OfferAction,
  payload?: OfferPayload,
): Promise<OfferActionResult> {
  if (!actorUserId) return { ok: false, code: "unauthenticated" };
  if (!uuidPattern.test(searchId) || !uuidPattern.test(homeId)) return { ok: false, code: "not_found" };
  const [home] = await getDb().select({ id: homes.id, searchId: homes.searchId }).from(homes).where(eq(homes.id, homeId));
  if (!home || home.searchId !== searchId) return { ok: false, code: "not_found" };
  const access = await requireMember(actorUserId, home.searchId);
  if (!access.ok) return access;

  const rows = await getDb().select().from(offerIntents).where(eq(offerIntents.homeId, homeId));
  if (rows.some((row) => row.searchId !== home.searchId)) return fail("not_found", access.userId, searchId, homeId);
  const open = rows.find((row) => row.status === "draft" || row.status === "sent" || row.status === "acknowledged");

  if (open?.status === "draft" && access.role === "realtor" && action !== "create") {
    return fail("not_found", access.userId, searchId, homeId);
  }
  if (buyerActions.has(action) && access.role !== "buyer") return fail("forbidden", access.userId, searchId, homeId);
  if (action === "acknowledge" && access.role !== "realtor") return fail("forbidden", access.userId, searchId, homeId);

  if (action === "create") {
    if (open) return { ok: false, code: "offer_open_exists" };
    const parsed = readTerms(payload);
    if (!parsed.ok) return parsed;
    return createDraft(access.userId, searchId, homeId, parsed.terms);
  }

  if (action === "update" || action === "delete") {
    if (open?.status !== "draft") {
      if (rows.some((row) => row.status === "sent" || row.status === "acknowledged" || row.status === "withdrawn")) {
        return { ok: false, code: "immutable" };
      }
      return { ok: false, code: "illegal_transition" };
    }
    if (action === "delete") {
      const removed = await getDb().transaction(async (tx) => {
        if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
        const loaded = await loadWritable(tx, searchId, homeId, open.id);
        if (!loaded.ok) return loaded;
        if (beforeOfferWrite) await beforeOfferWrite(tx);
        const deleted = await tx
          .delete(offerIntents)
          .where(
            and(eq(offerIntents.id, open.id), eq(offerIntents.status, "draft"), eq(offerIntents.searchId, loaded.home.searchId)),
          )
          .returning({ id: offerIntents.id });
        if (deleted.length !== 1) return { ok: false as const, code: "illegal_transition" as const };
        return { ok: true as const, offerIntentId: open.id, status: null, emailDelivered: true };
      });
      return removed;
    }
    const parsed = readTerms(payload);
    if (!parsed.ok) return parsed;
    const updated = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
      const loaded = await loadWritable(tx, searchId, homeId, open.id);
      if (!loaded.ok) return loaded;
      if (beforeOfferWrite) await beforeOfferWrite(tx);
      const changed = await tx
        .update(offerIntents)
        .set({
          offerPriceCents: parsed.terms.offerPriceCents,
          inspection: parsed.terms.inspection,
          financing: parsed.terms.financing,
          appraisal: parsed.terms.appraisal,
          saleOfCurrentHome: parsed.terms.saleOfCurrentHome,
          contingencyOther: parsed.terms.contingencyOther,
          note: parsed.terms.note,
          updatedAt: new Date(),
        })
        .where(
          and(eq(offerIntents.id, open.id), eq(offerIntents.status, "draft"), eq(offerIntents.searchId, loaded.home.searchId)),
        )
        .returning({ id: offerIntents.id });
      if (changed.length !== 1) return { ok: false as const, code: "illegal_transition" as const };
      return { ok: true as const, offerIntentId: open.id, status: "draft" as const, emailDelivered: true };
    });
    return updated;
  }

  if (action === "send") {
    if (!open || open.status !== "draft") return { ok: false, code: "illegal_transition" };
    const outcome = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
      const loaded = await loadWritable(tx, searchId, homeId, open.id);
      if (!loaded.ok) return loaded;
      if (beforeOfferWrite) await beforeOfferWrite(tx);
      const changed = await tx
        .update(offerIntents)
        .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
        .where(
          and(eq(offerIntents.id, open.id), eq(offerIntents.status, "draft"), eq(offerIntents.searchId, loaded.home.searchId)),
        )
        .returning();
      if (changed.length !== 1 || !changed[0]) return { ok: false as const, code: "illegal_transition" as const };
      await tx.insert(offerIntentEvents).values({
        offerIntentId: open.id,
        fromStatus: "draft",
        toStatus: "sent",
        action: "send",
        actorUserId: access.userId,
      });
      const saved = changed[0];
      const link = `${appOrigin()}/s/${loaded.home.searchId}/homes/${homeId}`;
      return {
        ok: true as const,
        offerIntentId: open.id,
        status: "sent" as const,
        recipients: await emailsFor(tx, loaded.home.searchId, ["realtor"]),
        mail: mailFor({
          kind: "send",
          searchName: loaded.searchName,
          label: offerHomeLabel(loaded.home),
          priceCents: Number(saved.offerPriceCents),
          inspection: saved.inspection,
          financing: saved.financing,
          appraisal: saved.appraisal,
          saleOfCurrentHome: saved.saleOfCurrentHome,
          contingencyOther: saved.contingencyOther,
          note: saved.note,
          ackNote: saved.ackNote,
          link,
        }),
      };
    });
    if (!outcome.ok) return outcome;
    return deliver(access.userId, searchId, homeId, outcome.offerIntentId, "sent", outcome.recipients, outcome.mail);
  }

  if (action === "acknowledge") {
    if (!open || open.status !== "sent") return { ok: false, code: "illegal_transition" };
    const ack = optionalText(payload?.ackNote, 2000);
    if (!ack.ok) return ack;
    const outcome = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
      const loaded = await loadWritable(tx, searchId, homeId, open.id);
      if (!loaded.ok) return loaded;
      if (beforeOfferWrite) await beforeOfferWrite(tx);
      const changed = await tx
        .update(offerIntents)
        .set({
          status: "acknowledged",
          acknowledgedAt: new Date(),
          acknowledgedByUserId: access.userId,
          ackNote: ack.value,
          updatedAt: new Date(),
        })
        .where(
          and(eq(offerIntents.id, open.id), eq(offerIntents.status, "sent"), eq(offerIntents.searchId, loaded.home.searchId)),
        )
        .returning();
      if (changed.length !== 1 || !changed[0]) return { ok: false as const, code: "illegal_transition" as const };
      await tx.insert(offerIntentEvents).values({
        offerIntentId: open.id,
        fromStatus: "sent",
        toStatus: "acknowledged",
        action: "acknowledge",
        actorUserId: access.userId,
      });
      const link = `${appOrigin()}/s/${loaded.home.searchId}/homes/${homeId}`;
      return {
        ok: true as const,
        offerIntentId: open.id,
        recipients: await emailsFor(tx, loaded.home.searchId, ["buyer", "partner"]),
        mail: mailFor({
          kind: "acknowledge",
          searchName: loaded.searchName,
          label: offerHomeLabel(loaded.home),
          priceCents: Number(changed[0].offerPriceCents),
          inspection: changed[0].inspection,
          financing: changed[0].financing,
          appraisal: changed[0].appraisal,
          saleOfCurrentHome: changed[0].saleOfCurrentHome,
          contingencyOther: changed[0].contingencyOther,
          note: changed[0].note,
          ackNote: changed[0].ackNote,
          link,
        }),
      };
    });
    if (!outcome.ok) return outcome;
    return deliver(
      access.userId,
      searchId,
      homeId,
      outcome.offerIntentId,
      "acknowledged",
      outcome.recipients,
      outcome.mail,
    );
  }

  if (action === "withdraw") {
    if (!open || (open.status !== "sent" && open.status !== "acknowledged")) {
      return { ok: false, code: "illegal_transition" };
    }
    const expected = open.status;
    const outcome = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, actorUserId, searchId)) return { ok: false as const, code: "not_found" as const };
      const loaded = await loadWritable(tx, searchId, homeId, open.id);
      if (!loaded.ok) return loaded;
      if (beforeOfferWrite) await beforeOfferWrite(tx);
      const changed = await tx
        .update(offerIntents)
        .set({
          status: "withdrawn",
          withdrawnAt: new Date(),
          withdrawnByUserId: access.userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(offerIntents.id, open.id),
            eq(offerIntents.status, expected),
            eq(offerIntents.searchId, loaded.home.searchId),
          ),
        )
        .returning();
      if (changed.length !== 1 || !changed[0]) return { ok: false as const, code: "illegal_transition" as const };
      await tx.insert(offerIntentEvents).values({
        offerIntentId: open.id,
        fromStatus: expected,
        toStatus: "withdrawn",
        action: "withdraw",
        actorUserId: access.userId,
      });
      const saved = changed[0];
      const link = `${appOrigin()}/s/${loaded.home.searchId}/homes/${homeId}`;
      return {
        ok: true as const,
        offerIntentId: open.id,
        recipients: await emailsFor(tx, loaded.home.searchId, ["realtor"]),
        mail: mailFor({
          kind: "withdraw",
          searchName: loaded.searchName,
          label: offerHomeLabel(loaded.home),
          priceCents: Number(saved.offerPriceCents),
          inspection: saved.inspection,
          financing: saved.financing,
          appraisal: saved.appraisal,
          saleOfCurrentHome: saved.saleOfCurrentHome,
          contingencyOther: saved.contingencyOther,
          note: saved.note,
          ackNote: saved.ackNote,
          link,
        }),
      };
    });
    if (!outcome.ok) return outcome;
    return deliver(access.userId, searchId, homeId, outcome.offerIntentId, "withdrawn", outcome.recipients, outcome.mail);
  }

  return { ok: false, code: "illegal_transition" };
}
