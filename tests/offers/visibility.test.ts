import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { createOfferAction, sendOfferAction } from "../../app/s/[searchId]/homes/[homeId]/offer-actions";
import OffersPage from "../../app/s/[searchId]/offers/page";
import SearchPage from "../../app/s/[searchId]/page";
import {
  offerEmailFailed,
  offerVisibilityDisclaimer,
  waitingOnRealtorLabel,
} from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { offersCopy } from "../../lib/copy/rest";
import { getDb } from "../../lib/db/client";
import { memberships, offerIntents } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { addHouseholdNote } from "../../lib/homes/collaborate";
import { getHome, listHomes, saveHome, type HomeDetail } from "../../lib/homes/commands";
import { getOfferIntent } from "../../lib/offers/read";
import { applyOfferAction, type OfferActionResult } from "../../lib/offers/transition";
import { countSentIntents } from "../../lib/searches/counts";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { buttonNames, elements, textContent } from "../helpers/html";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

const householdBody = "HOUSEHOLD-SECRET-NOTE-9f3a";
// The home page's offer disclaimer and send label (docs/specs/ui-overhaul.md § Copy). This search's
// realtor has no name, so the copy says "your realtor".
const detailDisclaimer = detailCopy.offerDisclaimer("your realtor");
// The realtor reads the request as theirs, as on Offers (docs/specs/ui-overhaul.md § Offers).
const realtorDisclaimer = detailCopy.offerDisclaimer("you");
const sendLabel = detailCopy.sendTo("your realtor");
const offerNote = "OFFER-NOTE-FOR-REALTOR-9f3a";
const offersPageDisclaimer = "Realti never sends anything to a seller.";

function flags(home: HomeDetail) {
  return {
    createOffer: home.can.createOffer,
    editOffer: home.can.editOffer,
    deleteOffer: home.can.deleteOffer,
    sendOffer: home.can.sendOffer,
    withdrawOffer: home.can.withdrawOffer,
    acknowledgeOffer: home.can.acknowledgeOffer,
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
  let searchId: string;
  let homeId: string;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    const reset = await resetApp();
    mailer = reset.mailer;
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
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
      { searchId, userId: removed.id, role: "realtor", removedAt: new Date() },
    ]);
    const saved = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/visible-offer",
      facts: { city: "Oakland", state: "CA" },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error("save");
    homeId = saved.homeId;
    expect((await addHouseholdNote(buyerId, searchId, homeId, householdBody)).ok).toBe(true);
  });

  async function detail(actorUserId: string) {
    const loaded = await getHome(actorUserId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error("home");
    return loaded.home;
  }

  async function renderDetail(query: { error?: string; offerEmail?: string } = {}) {
    return renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId }),
        searchParams: Promise.resolve(query),
      }),
    );
  }

  it("hides a draft from the realtor, lets the partner read it, and gates can flags on status", async () => {
    const none = await detail(buyerId);
    expect(flags(none)).toEqual({
      createOffer: true,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    expect(flags(await detail(partnerId)).createOffer).toBe(false);
    expect(flags(await detail(realtorId)).acknowledgeOffer).toBe(false);

    const created = await applyOfferAction(buyerId, searchId, homeId, "create", {
      offerPriceCents: 90_000_000,
      inspection: true,
      financing: false,
      appraisal: false,
      saleOfCurrentHome: false,
      note: offerNote,
    });
    assertOk(created);
    const id = created.offerIntentId ?? "";

    const buyer = await detail(buyerId);
    const partner = await detail(partnerId);
    const realtor = await detail(realtorId);
    expect(buyer.offerIntent).toMatchObject({ id, status: "draft", offerPriceCents: 90_000_000, note: offerNote });
    expect(typeof buyer.offerIntent?.offerPriceCents).toBe("number");
    expect(partner.offerIntent?.status).toBe("draft");
    expect(partner.offerHistory.map((offer) => offer.id)).toEqual([id]);
    expect(realtor.offerIntent).toBeNull();
    expect(realtor.offerHistory).toEqual([]);
    expect(JSON.stringify(realtor)).not.toContain(offerNote);
    expect(JSON.stringify(realtor)).not.toContain(householdBody);
    expect(await getOfferIntent(realtorId, searchId, id)).toEqual({ ok: false, code: "not_found" });
    const partnerRead = await getOfferIntent(partnerId, searchId, id);
    expect(partnerRead.ok).toBe(true);
    if (!partnerRead.ok) throw new Error("offer");
    expect(partnerRead.offer.note).toBe(offerNote);
    expect(flags(buyer)).toEqual({
      createOffer: false,
      editOffer: true,
      deleteOffer: true,
      sendOffer: true,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    expect(flags(partner)).toEqual({
      createOffer: false,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    expect(flags(realtor)).toEqual({
      createOffer: false,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    expect(await applyOfferAction(partnerId, searchId, homeId, "send")).toEqual({ ok: false, code: "forbidden" });
    expect(await applyOfferAction(realtorId, searchId, homeId, "acknowledge")).toEqual({
      ok: false,
      code: "not_found",
    });

    // The form itself sits in a sheet behind Edit; the page shows the draft's status card.
    await signIn("buyer@example.com", mailer);
    const draftHtml = await renderDetail();
    expect(textContent(draftHtml)).toContain(detailDisclaimer);
    expect(textContent(draftHtml)).toContain(offerVisibilityDisclaimer);
    expect(buttonNames(draftHtml)).toEqual(expect.arrayContaining([sendLabel, detailCopy.editRequest]));
    await signIn("partner@example.com", mailer);
    const partnerHtml = await renderDetail();
    expect(textContent(partnerHtml)).toContain(detailDisclaimer);
    expect(partnerHtml).toContain(offerNote);
    expect(partnerHtml).toContain("$900,000");
    expect(buttonNames(partnerHtml)).not.toContain(detailCopy.editRequest);
    expect(buttonNames(partnerHtml)).not.toContain(sendLabel);
    expect(partnerHtml).not.toContain('name="offerPrice"');
    expect(partnerHtml).not.toContain('type="checkbox"');
    await signIn("realtor@example.com", mailer);
    const realtorHtml = await renderDetail();
    expect(realtorHtml).not.toContain(offerNote);
    expect(textContent(realtorHtml)).not.toContain(detailDisclaimer);
    expect(textContent(realtorHtml)).not.toContain(realtorDisclaimer);
    expect(textContent(realtorHtml)).not.toContain(sendLabel);
    expect(realtorHtml).not.toContain("$900,000");

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    expect(flags(await detail(buyerId))).toEqual({
      createOffer: false,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: true,
      acknowledgeOffer: false,
    });
    expect(flags(await detail(realtorId)).acknowledgeOffer).toBe(true);
    expect(flags(await detail(partnerId)).withdrawOffer).toBe(false);
    expect((await detail(buyerId)).offerIntent?.status).toBe("sent");
    expect((await detail(realtorId)).offerHistory.map((offer) => offer.id)).toEqual([id]);

    await signIn("buyer@example.com", mailer);
    const sentHtml = await renderDetail();
    expect(textContent(sentHtml)).toContain(detailDisclaimer);
    expect(sentHtml).not.toContain(offerVisibilityDisclaimer);
    expect(buttonNames(sentHtml)).toContain(detailCopy.withdraw);
    expect(buttonNames(sentHtml)).not.toContain(detailCopy.editRequest);
    expect(textContent(sentHtml)).not.toContain(sendLabel);
    await signIn("realtor@example.com", mailer);
    const ackHtml = await renderDetail();
    expect(textContent(ackHtml)).toContain(realtorDisclaimer);
    expect(textContent(ackHtml)).toContain(offersCopy.status.sent({ name: "you", you: true }));
    expect(buttonNames(ackHtml)).toContain(offersCopy.confirm);
    expect(textContent(ackHtml)).toContain(offersCopy.confirmNote("buyer@example.com"));
    expect(ackHtml).toContain(offerNote);

    assertOk(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", { ackNote: "seen" }));
    expect(flags(await detail(buyerId)).withdrawOffer).toBe(true);
    expect(flags(await detail(realtorId)).acknowledgeOffer).toBe(false);
    await signIn("realtor@example.com", mailer);
    const acknowledgedHtml = await renderDetail();
    expect(textContent(acknowledgedHtml)).toContain(realtorDisclaimer);
    expect(textContent(acknowledgedHtml)).toContain(offersCopy.status.acknowledged("you"));
    expect(buttonNames(acknowledgedHtml)).not.toContain(offersCopy.confirm);
    expect(textContent(acknowledgedHtml)).not.toContain(offersCopy.confirmNote("buyer@example.com"));
    expect(acknowledgedHtml).toContain("seen");
    await signIn("buyer@example.com", mailer);
    expect(textContent(await renderDetail())).toContain(offersCopy.status.acknowledged("realtor@example.com"));

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "withdraw"));
    const withdrawn = await detail(buyerId);
    expect(withdrawn.offerIntent).toBeNull();
    expect(flags(withdrawn).createOffer).toBe(true);
    expect(withdrawn.offerHistory[0]?.status).toBe("withdrawn");
    await signIn("buyer@example.com", mailer);
    const offersHtml = await renderToStaticMarkup(
      await OffersPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // docs/specs/ui-overhaul.md § Offers: the page subtitle carries the disclaimer.
    expect(textContent(offersHtml)).toContain(offersPageDisclaimer);
    expect(textContent(offersHtml)).toContain("Withdrawn");
  });

  it("emails city and state, the price, and not a household note", async () => {
    assertOk(
      await applyOfferAction(buyerId, searchId, homeId, "create", {
        offerPriceCents: 90_000_000,
        inspection: true,
        financing: false,
        appraisal: false,
        saleOfCurrentHome: true,
        contingencyOther: "radon test",
        note: offerNote,
      }),
    );
    const before = mailer.sent.length;
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    const sent = mailer.sent.slice(before);
    expect(sent.map((mail) => mail.to)).toEqual(["realtor@example.com"]);
    const text = sent.map((mail) => mail.text).join("\n");
    expect(text).toContain("Oakland, CA");
    expect(text).toContain("90000000");
    expect(text).toContain("Inspection");
    expect(text).toContain("Sale of current home");
    expect(text).toContain("radon test");
    expect(text).toContain(offerNote);
    expect(text).toContain(`/s/${searchId}/homes/${homeId}`);
    expect(text).not.toContain(householdBody);
    expect(text).not.toContain("Financing");
    expect(JSON.stringify(sent)).not.toContain(householdBody);
  });

  it("counts sent intents on the switcher and the list rows, and not drafts", async () => {
    // The list card no longer says "Waiting on realtor" (docs/specs/ui-overhaul.md § Homes list);
    // the switcher and Offers do. The list rows still carry it.
    const waitingRows = async () => {
      const listed = await listHomes(partnerId, searchId);
      if (!listed.ok) throw new Error(listed.code);
      return listed.homes.filter((home) => home.waitingOnRealtor).map((home) => home.id);
    };
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "create", { offerPriceCents: 90_000_000 }));
    expect(await countSentIntents(searchId)).toBe(0);
    await signIn("partner@example.com", mailer);
    const draftPage = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    // The switcher card (docs/specs/ui-overhaul.md § Switcher) shows the count only when there is one.
    expect(draftPage).toContain("Partner · 1 home");
    expect(draftPage).not.toContain("waiting on");
    const draftList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(draftList).not.toContain(waitingOnRealtorLabel);
    expect(await waitingRows()).toEqual([]);

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    expect(await countSentIntents(searchId)).toBe(1);
    const sentPage = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(sentPage).toContain("Partner · 1 home");
    expect(sentPage).toContain("1 waiting on realtor@example.com");
    const sentList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(sentList).not.toContain(waitingOnRealtorLabel);
    expect(await waitingRows()).toEqual([homeId]);

    assertOk(await applyOfferAction(realtorId, searchId, homeId, "acknowledge", {}));
    expect(await countSentIntents(searchId)).toBe(0);
    const acknowledgedPage = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(acknowledgedPage).toContain("Partner · 1 home");
    expect(acknowledgedPage).not.toContain("waiting on");
    const acknowledgedList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(acknowledgedList).not.toContain(waitingOnRealtorLabel);
    expect(await waitingRows()).toEqual([]);

    const second = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/second-sent",
      facts: { city: "Berkeley", state: "CA" },
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("second");
    assertOk(await applyOfferAction(buyerId, searchId, second.homeId, "create", { offerPriceCents: 50_000_000, note: "older-draft" }));
    assertOk(await applyOfferAction(buyerId, searchId, homeId, "withdraw"));
    assertOk(
      await applyOfferAction(buyerId, searchId, second.homeId, "update", { offerPriceCents: 50_000_000, note: "older-draft" }),
    );
    assertOk(await applyOfferAction(buyerId, searchId, second.homeId, "send"));
    expect(await countSentIntents(searchId)).toBe(1);
    const mixed = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(mixed).toContain("Partner · 2 homes");
    expect(mixed).toContain("1 waiting on realtor@example.com");
  });

  it("sorts visible offers by activity time and omits drafts for the realtor", async () => {
    const older = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/older-offer",
      facts: { city: "Older", state: "CA" },
    });
    expect(older.ok).toBe(true);
    if (!older.ok) throw new Error("older");
    const first = await applyOfferAction(buyerId, searchId, homeId, "create", {
      offerPriceCents: 11_100,
      note: "newer-draft",
    });
    const second = await applyOfferAction(buyerId, searchId, older.homeId, "create", {
      offerPriceCents: 22_200,
      note: "older-draft",
    });
    assertOk(first);
    assertOk(second);
    await getDb().execute(sql`
      update offer_intents
      set created_at = '2020-01-02T00:00:00Z', sent_at = null, acknowledged_at = null, withdrawn_at = null
      where id = ${first.offerIntentId}::uuid
    `);
    await getDb().execute(sql`
      update offer_intents
      set created_at = '2020-01-03T00:00:00Z', sent_at = null, acknowledged_at = null, withdrawn_at = null
      where id = ${second.offerIntentId}::uuid
    `);
    await signIn("buyer@example.com", mailer);
    const html = renderToStaticMarkup(
      await OffersPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
    );
    expect(html.indexOf("older-draft")).toBeGreaterThan(-1);
    expect(html.indexOf("older-draft")).toBeLessThan(html.indexOf("newer-draft"));
    expect(elements(html, "article")).toHaveLength(2);
    expect(textContent(html).split(offersPageDisclaimer).length - 1).toBe(1);

    await getDb().execute(sql`
      update offer_intents
      set created_at = '2020-01-04T00:00:00Z'
      where id = ${first.offerIntentId}::uuid or id = ${second.offerIntentId}::uuid
    `);
    const tied = renderToStaticMarkup(
      await OffersPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
    );
    const expected = [first.offerIntentId ?? "", second.offerIntentId ?? ""].sort((a, b) => b.localeCompare(a));
    const [firstRow] = await getDb().select().from(offerIntents).where(eq(offerIntents.id, expected[0] ?? ""));
    const [secondRow] = await getDb().select().from(offerIntents).where(eq(offerIntents.id, expected[1] ?? ""));
    expect(tied.indexOf(String(firstRow?.note))).toBeLessThan(tied.indexOf(String(secondRow?.note)));

    assertOk(await applyOfferAction(buyerId, searchId, homeId, "send"));
    await signIn("realtor@example.com", mailer);
    const realtorHtml = renderToStaticMarkup(
      await OffersPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
    );
    expect(realtorHtml).toContain("newer-draft");
    expect(realtorHtml).not.toContain("older-draft");
    expect(textContent(realtorHtml)).toContain(offersPageDisclaimer);
  });

  it("rejects an extra decimal place and keeps a comma price in cents", async () => {
    await signIn("buyer@example.com", mailer);
    const bad = new FormData();
    bad.set("searchId", searchId);
    bad.set("homeId", homeId);
    bad.set("offerPrice", "10.999");
    const badPath = await redirectPath(() => createOfferAction(bad));
    expect(badPath).toContain("error=validation");
    expect(await getDb().select().from(offerIntents)).toHaveLength(0);

    const form = new FormData();
    form.set("searchId", searchId);
    form.set("homeId", homeId);
    form.set("offerPrice", "1,234.50");
    form.set("inspection", "on");
    form.set("note", "comma price");
    const path = await redirectPath(() => createOfferAction(form));
    expect(path).toBe(`/s/${searchId}/homes/${homeId}`);
    const loaded = await detail(buyerId);
    expect(loaded.offerIntent?.offerPriceCents).toBe(123450);
    expect(loaded.offerIntent?.inspection).toBe(true);
    expect(loaded.offerIntent?.financing).toBe(false);

    mailer.failNext = true;
    const send = new FormData();
    send.set("searchId", searchId);
    send.set("homeId", homeId);
    const sendPath = await redirectPath(() => sendOfferAction(send));
    expect(sendPath).toBe(`/s/${searchId}/homes/${homeId}?offerEmail=failed`);
    expect((await detail(buyerId)).offerIntent?.status).toBe("sent");
    const failedHtml = await renderDetail({ offerEmail: "failed" });
    expect(failedHtml).toContain(offerEmailFailed);
    expect(textContent(failedHtml)).toContain(detailDisclaimer);
  });
});
