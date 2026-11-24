import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { memberships, offerIntentEvents, offerIntents } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { addHouseholdNote } from "../../lib/homes/collaborate";
import { getHome, saveHome } from "../../lib/homes/commands";
import {
  applyOfferAction,
  setBeforeOfferWriteForTests,
  type OfferActionResult,
  type OfferPayload,
} from "../../lib/offers/transition";
import { setDisplayName } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

const householdBody = "HOUSEHOLD-SECRET-NOTE-9f3a";
const offerNote = "OFFER-NOTE-FOR-REALTOR-9f3a";
const ackNote = "ACK-NOTE-9f3a";

function terms(overrides: Partial<OfferPayload> = {}): OfferPayload {
  return {
    offerPriceCents: 90_000_000,
    inspection: false,
    financing: false,
    appraisal: false,
    saleOfCurrentHome: false,
    contingencyOther: null,
    note: offerNote,
    ...overrides,
  };
}

function assertOk(result: OfferActionResult): asserts result is Extract<OfferActionResult, { ok: true }> {
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error(result.code);
}

describe("docs/specs/shared-search.md", () => {
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let removedRealtorId: string;
  let searchId: string;
  let homeId: string;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    const reset = await resetApp();
    mailer = reset.mailer;
    setBeforeOfferWriteForTests(null);
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const removed = await insertUser("removed-realtor@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    realtorId = realtor.id;
    removedRealtorId = removed.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
      { searchId, userId: removedRealtorId, role: "realtor", removedAt: new Date() },
    ]);
    await setDisplayName(buyerId, "Bea");
    await setDisplayName(realtorId, "Rae");
    const saved = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/offer-home",
      facts: { city: "Oakland", state: "CA" },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error("save");
    homeId = saved.homeId;
    expect((await addHouseholdNote(buyerId, searchId, homeId, householdBody)).ok).toBe(true);
  });

  async function events(offerIntentId: string) {
    return getDb().select().from(offerIntentEvents).where(eq(offerIntentEvents.offerIntentId, offerIntentId));
  }

  async function priceOf(offerIntentId: string) {
    const [row] = await getDb().select().from(offerIntents).where(eq(offerIntents.id, offerIntentId));
    return row;
  }

  it("creates, updates, and deletes a draft, then records only the create event", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms({ inspection: true }));
    assertOk(created);
    expect(created.status).toBe("draft");
    expect(created.emailDelivered).toBe(true);
    expect(created.offerIntentId).toEqual(expect.any(String));
    const id = created.offerIntentId ?? "";
    const row = await priceOf(id);
    expect(row?.searchId).toBe(searchId);
    expect(row?.status).toBe("draft");
    expect(Number(row?.offerPriceCents)).toBe(90_000_000);
    expect(row?.inspection).toBe(true);
    expect(row?.financing).toBe(false);
    expect(row?.appraisal).toBe(false);
    expect(row?.saleOfCurrentHome).toBe(false);
    expect(row?.note).toBe(offerNote);
    expect(row?.ackNote).toBeNull();
    const createdEvents = await events(id);
    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toMatchObject({ fromStatus: null, toStatus: "draft", action: "create", actorUserId: buyerId });
    expect(mailer.sent).toHaveLength(0);

    const updated = await applyOfferAction(
      buyerId,
      searchId,
      homeId,
      "update",
      terms({
        offerPriceCents: 80_000_000,
        inspection: false,
        financing: false,
        appraisal: false,
        saleOfCurrentHome: false,
        contingencyOther: null,
        note: "revised",
      }),
    );
    assertOk(updated);
    expect(updated).toMatchObject({ offerIntentId: id, status: "draft", emailDelivered: true });
    const revised = await priceOf(id);
    expect(Number(revised?.offerPriceCents)).toBe(80_000_000);
    expect(revised?.inspection).toBe(false);
    expect(revised?.note).toBe("revised");
    expect(revised?.status).toBe("draft");
    expect(await events(id)).toHaveLength(1);

    const removed = await applyOfferAction(buyerId, searchId, homeId, "delete");
    assertOk(removed);
    expect(removed).toMatchObject({ offerIntentId: id, status: null, emailDelivered: true });
    expect(await priceOf(id)).toBeUndefined();
    expect(await events(id)).toHaveLength(0);
    expect(mailer.sent).toHaveLength(0);
  });

  it("sends, acknowledges, and withdraws, then lets the buyer open a new draft", async () => {
    const created = await applyOfferAction(
      buyerId,
      searchId,
      homeId,
      "create",
      terms({
        inspection: true,
        saleOfCurrentHome: true,
        contingencyOther: "radon test",
      }),
    );
    assertOk(created);
    const id = created.offerIntentId ?? "";
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((message?: unknown) => {
      lines.push(String(message));
    });
    let sent: OfferActionResult;
    try {
      sent = await applyOfferAction(buyerId, searchId, homeId, "send");
    } finally {
      spy.mockRestore();
    }
    assertOk(sent);
    expect(sent).toMatchObject({ offerIntentId: id, status: "sent", emailDelivered: true });
    const sentRow = await priceOf(id);
    expect(sentRow?.status).toBe("sent");
    expect(sentRow?.sentAt).toBeInstanceOf(Date);
    expect(sentRow?.acknowledgedAt).toBeNull();
    const sentEvents = await events(id);
    expect(sentEvents.map((event) => event.action)).toEqual(["create", "send"]);
    expect(sentEvents[1]).toMatchObject({ fromStatus: "draft", toStatus: "sent", actorUserId: buyerId });
    expect(mailer.sent.map((mail) => mail.to)).toEqual(["realtor@example.com"]);
    expect(mailer.sent[0]?.text).toContain("Client search");
    expect(mailer.sent[0]?.text).toContain("Oakland, CA");
    expect(mailer.sent[0]?.text).toContain("90000000");
    expect(mailer.sent[0]?.text).toContain("Inspection");
    expect(mailer.sent[0]?.text).toContain("Sale of current home");
    expect(mailer.sent[0]?.text).toContain("radon test");
    expect(mailer.sent[0]?.text).toContain(offerNote);
    expect(mailer.sent[0]?.text).toContain(`/s/${searchId}/homes/${homeId}`);
    expect(mailer.sent[0]?.text).not.toContain("Financing");
    expect(mailer.sent[0]?.text).not.toContain("Appraisal");
    expect(JSON.stringify(mailer.sent)).not.toContain(householdBody);
    expect(lines.some((line) => line.includes("\"event\":\"offer.sent\""))).toBe(true);
    expect(lines.join("\n")).not.toContain(offerNote);
    expect(lines.join("\n")).not.toContain(householdBody);
    expect(mailer.sent.some((mail) => mail.to === "removed-realtor@example.com")).toBe(false);
    expect(mailer.sent.some((mail) => mail.to === "partner@example.com")).toBe(false);

    const beforeAck = mailer.sent.length;
    const acknowledged = await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote });
    assertOk(acknowledged);
    expect(acknowledged).toMatchObject({ offerIntentId: id, status: "acknowledged", emailDelivered: true });
    const ackRow = await priceOf(id);
    expect(ackRow?.status).toBe("acknowledged");
    expect(ackRow?.acknowledgedAt).toBeInstanceOf(Date);
    expect(ackRow?.acknowledgedByUserId).toBe(realtorId);
    expect(ackRow?.ackNote).toBe(ackNote);
    expect(ackRow?.sentAt).toBeInstanceOf(Date);
    const ackEvents = await events(id);
    expect(ackEvents[2]).toMatchObject({
      fromStatus: "sent",
      toStatus: "acknowledged",
      action: "acknowledge",
      actorUserId: realtorId,
    });
    const ackMail = mailer.sent.slice(beforeAck);
    expect(ackMail.map((mail) => mail.to).sort()).toEqual(["buyer@example.com", "partner@example.com"]);
    expect(ackMail.every((mail) => mail.text.includes(ackNote))).toBe(true);
    expect(ackMail.every((mail) => mail.text.includes(`/s/${searchId}/homes/${homeId}`))).toBe(true);
    expect(ackMail.some((mail) => mail.to === "realtor@example.com")).toBe(false);
    expect(JSON.stringify(ackMail)).not.toContain(householdBody);

    const detail = await getHome(buyerId, searchId, homeId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) throw new Error("home");
    expect(detail.home.offerIntent).toMatchObject({
      id,
      status: "acknowledged",
      offerPriceCents: 90_000_000,
      ackNote,
      acknowledgedByDisplayName: "Rae",
    });
    expect(typeof detail.home.offerIntent?.offerPriceCents).toBe("number");
    expect(detail.home.offerIntent?.acknowledgedAt).toEqual(expect.any(String));

    const beforeWithdraw = mailer.sent.length;
    const withdrawn = await applyOfferAction(buyerId, searchId, homeId, "withdraw");
    assertOk(withdrawn);
    expect(withdrawn).toMatchObject({ offerIntentId: id, status: "withdrawn", emailDelivered: true });
    const withdrawnRow = await priceOf(id);
    expect(withdrawnRow?.status).toBe("withdrawn");
    expect(withdrawnRow?.withdrawnAt).toBeInstanceOf(Date);
    expect(withdrawnRow?.withdrawnByUserId).toBe(buyerId);
    expect(withdrawnRow?.ackNote).toBe(ackNote);
    expect(withdrawnRow?.acknowledgedByUserId).toBe(realtorId);
    expect(withdrawnRow?.acknowledgedAt).toBeInstanceOf(Date);
    expect((await events(id)).map((event) => event.action)).toEqual(["create", "send", "acknowledge", "withdraw"]);
    const withdrawMail = mailer.sent.slice(beforeWithdraw);
    expect(withdrawMail.map((mail) => mail.to)).toEqual(["realtor@example.com"]);
    expect(withdrawMail[0]?.text).toContain("The buyer withdrew the request.");
    expect(withdrawMail[0]?.text).toContain(offerNote);
    expect(withdrawMail[0]?.text).not.toContain(householdBody);

    const after = await getHome(buyerId, searchId, homeId);
    expect(after.ok).toBe(true);
    if (!after.ok) throw new Error("home");
    expect(after.home.offerIntent).toBeNull();
    expect(after.home.offerHistory.map((offer) => offer.id)).toEqual([id]);
    expect(after.home.offerHistory[0]).toMatchObject({ status: "withdrawn", ackNote, acknowledgedByDisplayName: "Rae" });
    expect(after.home.can.createOffer).toBe(true);

    const again = await applyOfferAction(buyerId, searchId, homeId, "create", terms({ offerPriceCents: 70_000_000, note: "second" }));
    assertOk(again);
    expect(again.offerIntentId).not.toBe(id);
    expect(again.status).toBe("draft");
    const history = await getHome(buyerId, searchId, homeId);
    expect(history.ok).toBe(true);
    if (!history.ok) throw new Error("home");
    expect(history.home.offerIntent?.id).toBe(again.offerIntentId);
    expect(history.home.offerHistory.map((offer) => offer.status)).toEqual(["draft", "withdrawn"]);
  });

  it("keeps the sent row when the realtor email throws", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    assertOk(created);
    const id = created.offerIntentId ?? "";
    mailer.failNext = true;
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((line) => {
      lines.push(String(line));
      return true;
    });
    let sent: OfferActionResult;
    try {
      sent = await applyOfferAction(buyerId, searchId, homeId, "send");
    } finally {
      spy.mockRestore();
    }
    assertOk(sent);
    expect(sent).toMatchObject({ offerIntentId: id, status: "sent", emailDelivered: false });
    expect((await priceOf(id))?.status).toBe("sent");
    expect(mailer.sent).toHaveLength(0);
    expect(lines.some((line) => line.includes("\"event\":\"email.failed\""))).toBe(true);
    expect(lines.join("\n")).not.toContain(offerNote);
    expect(await applyOfferAction(buyerId, searchId, homeId, "send")).toEqual({ ok: false, code: "illegal_transition" });
    expect((await priceOf(id))?.status).toBe("sent");
  });

  it("uses the address when it is present and a saved home when city and state are null", async () => {
    const addressed = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/addressed",
      facts: { addressLine: "215 Valley St", city: "Oakland", state: "CA" },
    });
    expect(addressed.ok).toBe(true);
    if (!addressed.ok) throw new Error("address");
    const blank = await saveHome(buyerId, searchId, { url: "https://example.com/listing/blank-label" });
    expect(blank.ok).toBe(true);
    if (!blank.ok) throw new Error("blank");
    const spaced = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/spaced",
      facts: { addressLine: "   ", city: "Berkeley", state: "CA" },
    });
    expect(spaced.ok).toBe(true);
    if (!spaced.ok) throw new Error("spaced");

    assertOk(await applyOfferAction(buyerId, searchId, addressed.homeId, "create", terms({ note: "addressed-note" })));
    assertOk(await applyOfferAction(buyerId, searchId, addressed.homeId, "send"));
    expect(mailer.sent.at(-1)?.text).toContain("215 Valley St");

    assertOk(await applyOfferAction(buyerId, searchId, blank.homeId, "create", terms({ note: "blank-note" })));
    assertOk(await applyOfferAction(buyerId, searchId, blank.homeId, "send"));
    expect(mailer.sent.at(-1)?.text).toContain("a saved home");

    assertOk(await applyOfferAction(buyerId, searchId, spaced.homeId, "create", terms({ note: "spaced-note" })));
    assertOk(await applyOfferAction(buyerId, searchId, spaced.homeId, "send"));
    expect(mailer.sent.at(-1)?.text).toContain("Berkeley, CA");
    expect(mailer.sent.at(-1)?.text).not.toContain("HOUSEHOLD");
  });

  it("returns one sent row and one illegal_transition when two sends race", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    assertOk(created);
    const id = created.offerIntentId ?? "";
    const [first, second] = await Promise.all([
      applyOfferAction(buyerId, searchId, homeId, "send"),
      applyOfferAction(buyerId, searchId, homeId, "send"),
    ]);
    const outcomes = [first, second];
    expect(outcomes.filter((item) => item.ok && item.status === "sent")).toHaveLength(1);
    expect(outcomes.filter((item) => !item.ok && item.code === "illegal_transition")).toHaveLength(1);
    expect((await priceOf(id))?.status).toBe("sent");
    expect(mailer.sent.filter((mail) => mail.to === "realtor@example.com")).toHaveLength(1);
    expect((await events(id)).filter((event) => event.action === "send")).toHaveLength(1);
  });

  it("returns one acknowledgement and one illegal_transition when two acknowledges race", async () => {
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "create", terms()));
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    const before = mailer.sent.length;
    const [first, second] = await Promise.all([
      applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "seen" }),
      applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "also" }),
    ]);
    const outcomes = [first, second];
    expect(outcomes.filter((item) => item.ok && item.status === "acknowledged")).toHaveLength(1);
    expect(outcomes.filter((item) => !item.ok && item.code === "illegal_transition")).toHaveLength(1);
    const ackMails = mailer.sent.slice(before);
    expect(ackMails).toHaveLength(2);
    expect(ackMails.map((mail) => mail.to).sort()).toEqual(["buyer@example.com", "partner@example.com"]);
  });

  it("does not email when a conditional send matches zero rows", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    assertOk(created);
    const id = created.offerIntentId ?? "";
    setBeforeOfferWriteForTests(async (tx) => {
      await tx.execute(sql`update offer_intents set status = 'sent', sent_at = now() where id = ${id}::uuid`);
    });
    const lost = await applyOfferAction(buyerId, searchId, homeId, "send");
    expect(lost).toEqual({ ok: false, code: "illegal_transition" });
    expect(mailer.sent).toHaveLength(0);
    expect((await events(id)).map((event) => event.action)).toEqual(["create"]);
  });

  it("does not email when a conditional acknowledge matches zero rows", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    assertOk(created);
    const id = created.offerIntentId ?? "";
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    const before = mailer.sent.length;
    setBeforeOfferWriteForTests(async (tx) => {
      await tx.execute(sql`
        update offer_intents
        set status = 'acknowledged', acknowledged_at = now(), acknowledged_by_user_id = ${realtorId}
        where id = ${id}::uuid
      `);
    });
    const lost = await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "late" });
    expect(lost).toEqual({ ok: false, code: "illegal_transition" });
    expect(mailer.sent).toHaveLength(before);
    expect((await priceOf(id))?.ackNote).toBeNull();
  });

  it("returns offer_open_exists when a second open insert loses the unique index", async () => {
    setBeforeOfferWriteForTests(async (tx) => {
      await tx.execute(sql`
        insert into offer_intents (
          home_id, search_id, created_by_user_id, offer_price_cents,
          inspection, financing, appraisal, sale_of_current_home, status
        ) values (
          ${homeId}::uuid, ${searchId}::uuid, ${buyerId}, 1,
          false, false, false, false, 'draft'
        )
      `);
    });
    const raced = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    expect(raced).toEqual({ ok: false, code: "offer_open_exists" });
    const rows = await getDb().select().from(offerIntents).where(eq(offerIntents.homeId, homeId));
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.offerPriceCents)).toBe(1);
  });

  it("returns offer_open_exists for an open draft, sent, or acknowledged row and not for withdrawn", async () => {
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "create", terms()));
    expect(await applyOfferAction(buyerId, searchId, homeId, "create", terms({ offerPriceCents: 2 }))).toEqual({
      ok: false,
      code: "offer_open_exists",
    });
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    expect(await applyOfferAction(buyerId, searchId, homeId, "create", terms({ offerPriceCents: 3 }))).toEqual({
      ok: false,
      code: "offer_open_exists",
    });
    assertOk(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: null }));
    const noNote = await getHome(buyerId, searchId, homeId);
    expect(noNote.ok).toBe(true);
    if (!noNote.ok) throw new Error("home");
    expect(noNote.home.offerIntent?.ackNote).toBeNull();
    expect(await applyOfferAction(buyerId, searchId, homeId, "create", terms({ offerPriceCents: 4 }))).toEqual({
      ok: false,
      code: "offer_open_exists",
    });
  });

  it("rejects the extra triples from the offer precedence", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", terms());
    assertOk(created);
    const id = created.offerIntentId ?? "";

    expect(await applyOfferAction(buyerId, searchId, homeId, "acknowledge", { ackNote: "nope" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "acknowledge", { ackNote: "nope" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "update", terms({ offerPriceCents: 1 }))).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "delete")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(partnerId, searchId, homeId, "send")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(partnerId, searchId, homeId, "create", terms({ offerPriceCents: 1 }))).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(buyerId, searchId, homeId, "withdraw")).toEqual({
      ok: false,
      code: "illegal_transition",
    });
    for (const action of ["acknowledge", "update", "delete", "send", "withdraw"] as const) {
      expect(await applyOfferAction(realtorId, searchId, homeId, action, terms())).toEqual({
        ok: false,
        code: "not_found",
      });
    }
    expect(Number((await priceOf(id))?.offerPriceCents)).toBe(90_000_000);

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    expect(await applyOfferAction(buyerId, searchId, homeId, "update", terms({ offerPriceCents: -1 }))).toEqual({
      ok: false,
      code: "immutable",
    });
    expect(await applyOfferAction(buyerId, searchId, homeId, "delete")).toEqual({ ok: false, code: "immutable" });
    expect(await applyOfferAction(partnerId, searchId, homeId, "update", terms({ offerPriceCents: 5 }))).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "acknowledge")).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "withdraw")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(realtorId, searchId, homeId, "create", terms())).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(realtorId, searchId, homeId, "update", terms())).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await applyOfferAction(realtorId, searchId, homeId, "delete")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(realtorId, searchId, homeId, "send")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(realtorId, searchId, homeId, "withdraw")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(buyerId, searchId, homeId, "send")).toEqual({ ok: false, code: "illegal_transition" });
    expect(Number((await priceOf(id))?.offerPriceCents)).toBe(90_000_000);

    assertOk(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote }));
    expect(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "x".repeat(2001) })).toEqual({
      ok: false,
      code: "illegal_transition",
    });
    expect((await priceOf(id))?.ackNote).toBe(ackNote);
    expect(await applyOfferAction(buyerId, searchId, homeId, "update", terms())).toEqual({
      ok: false,
      code: "immutable",
    });
    expect(await applyOfferAction(buyerId, searchId, homeId, "delete")).toEqual({ ok: false, code: "immutable" });
    expect(await applyOfferAction(buyerId, searchId, homeId, "send")).toEqual({ ok: false, code: "illegal_transition" });

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "withdraw"));
    expect(await applyOfferAction(buyerId, searchId, homeId, "withdraw")).toEqual({
      ok: false,
      code: "illegal_transition",
    });
    expect(await applyOfferAction(buyerId, searchId, homeId, "update", terms())).toEqual({ ok: false, code: "immutable" });
    expect(await applyOfferAction(buyerId, searchId, homeId, "delete")).toEqual({ ok: false, code: "immutable" });
    expect(await applyOfferAction(buyerId, searchId, homeId, "send")).toEqual({ ok: false, code: "illegal_transition" });
    expect(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "again" })).toEqual({
      ok: false,
      code: "illegal_transition",
    });
    expect((await priceOf(id))?.status).toBe("withdrawn");
    expect((await priceOf(id))?.ackNote).toBe(ackNote);
  });

  it("validates price and text only after the actor is allowed to attempt the action", async () => {
    expect(await applyOfferAction(partnerId, searchId, homeId, "create", terms({ offerPriceCents: 0 }))).toEqual({
      ok: false,
      code: "forbidden",
    });
    for (const offerPriceCents of [0, -1, 10_000_000_001, 1.5]) {
      expect(await applyOfferAction(buyerId, searchId, homeId, "create", terms({ offerPriceCents }))).toEqual({
        ok: false,
        code: "validation",
      });
    }
    expect(await applyOfferAction(buyerId, searchId, homeId, "create", terms({ note: "x".repeat(2001) }))).toEqual({
      ok: false,
      code: "validation",
    });
    expect(
      await applyOfferAction(buyerId, searchId, homeId, "create", terms({ contingencyOther: "y".repeat(501) })),
    ).toEqual({ ok: false, code: "validation" });
    const edges = await applyOfferAction(buyerId, searchId, homeId, "create", terms({
      offerPriceCents: 1,
      note: "n".repeat(2000),
      contingencyOther: "c".repeat(500),
    }));
    assertOk(edges);
    expect(await applyOfferAction(buyerId, searchId, homeId, "update", terms({ offerPriceCents: 10_000_000_000 }))).toMatchObject({
      ok: true,
      status: "draft",
    });
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    expect(
      await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "a".repeat(2001) }),
    ).toEqual({ ok: false, code: "validation" });
    expect((await priceOf(edges.offerIntentId ?? ""))?.status).toBe("sent");
    assertOk(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "a".repeat(2000) }));
  });

  it("copies search id from the home and rejects a mismatched route or row", async () => {
    const created = await applyOfferAction(buyerId, searchId, homeId, "create", {
      ...terms(),
      searchId: "00000000-0000-4000-8000-000000000000",
    });
    assertOk(created);
    const id = created.offerIntentId ?? "";
    expect((await priceOf(id))?.searchId).toBe(searchId);

    const otherBuyer = await insertUser("other-buyer@example.com");
    const other = await createSearch(otherBuyer.id, "Other");
    expect(other.ok).toBe(true);
    if (!other.ok) throw new Error("other");
    await getDb().insert(memberships).values({ searchId: other.searchId, userId: buyerId, role: "partner" });
    expect(await applyOfferAction(buyerId, other.searchId, homeId, "update", terms({ offerPriceCents: 2 }))).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(Number((await priceOf(id))?.offerPriceCents)).toBe(90_000_000);

    const stranger = await insertUser("stranger@example.com");
    expect(await applyOfferAction(stranger.id, searchId, homeId, "send")).toEqual({ ok: false, code: "not_found" });
    expect(await applyOfferAction(null, searchId, homeId, "send")).toEqual({ ok: false, code: "unauthenticated" });
    expect(await applyOfferAction(buyerId, searchId, crypto.randomUUID(), "create", terms())).toEqual({
      ok: false,
      code: "not_found",
    });

    await getDb().execute(sql`update offer_intents set search_id = ${other.searchId}::uuid where id = ${id}::uuid`);
    expect(await applyOfferAction(buyerId, searchId, homeId, "update", terms({ offerPriceCents: 3 }))).toEqual({
      ok: false,
      code: "not_found",
    });
    const mismatched = await priceOf(id);
    expect(mismatched?.searchId).toBe(other.searchId);
    expect(Number(mismatched?.offerPriceCents)).toBe(90_000_000);
    expect(mismatched?.status).toBe("draft");
  });

  it("keeps the partial unique index for one open intent per home", async () => {
    const result = await getDb().execute(
      sql`select indexdef from pg_indexes where indexname = 'offer_intents_one_open_uidx'`,
    );
    const text = JSON.stringify(result);
    expect(text).toContain("offer_intents_one_open_uidx");
    expect(text).toContain("draft");
    expect(text).toContain("sent");
    expect(text).toContain("acknowledged");
  });
});
