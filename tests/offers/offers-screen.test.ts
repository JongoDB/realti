import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmOfferAction,
  deleteDraftAction,
  saveDraftAction,
  sendOfferAction,
  withdrawOfferAction,
} from "../../app/s/[searchId]/offers/actions";
import OffersPage from "../../app/s/[searchId]/offers/page";
import { getDb } from "../../lib/db/client";
import { homes, listingSiteControls, memberships, offerIntents } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { saveHome } from "../../lib/homes/commands";
import { setDisplayName } from "../../lib/members";
import { listSearchOffers } from "../../lib/offers/read";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { elements, links, textContent } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const zillowImage = "https://photos.zillowstatic.com/fp/offers-screen-cc_ft_960.jpg";

type Ids = {
  searchId: string;
  buyer: string;
  partner: string;
  realtor: string;
  family: string;
  sent: string;
  draft: string;
  confirmed: string;
  withdrawn: string;
};

async function must<T extends { ok: boolean }>(promise: Promise<T>) {
  const result = await promise;
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
}

async function home(searchId: string, actor: string, slug: string, facts: Record<string, unknown>, imageUrl?: string) {
  const saved = await must(
    saveHome(actor, searchId, {
      url: `https://www.zillow.com/homedetails/${slug}/${Math.floor(Math.random() * 1e8)}_zpid/`,
      facts,
      imageUrl,
    }),
  );
  return saved.homeId;
}

// Bea (buyer), Pat (partner), Rae (realtor), and Gran (family), with one request in each state.
async function seed(mailer: MemoryMailer): Promise<Ids> {
  const bea = await insertUser("buyer@example.com");
  const pat = await insertUser("partner@example.com");
  const rae = await insertUser("realtor@example.com");
  const gran = await insertUser("family@example.com");
  await setDisplayName(bea.id, "Bea Lane");
  await setDisplayName(pat.id, "Pat");
  await setDisplayName(rae.id, "Rae Ortiz");
  await setDisplayName(gran.id, "Gran");
  const { searchId } = await must(createSearch(bea.id, "Lake Norman search"));
  await getDb().insert(memberships).values([
    { searchId, userId: pat.id, role: "partner" },
    { searchId, userId: rae.id, role: "realtor" },
    { searchId, userId: gran.id, role: "family" },
  ]);
  const sentHome = await home(
    searchId,
    bea.id,
    "118-Dogwood-Hollow-Rd",
    { addressLine: "118 Dogwood Hollow Rd", city: "Mooresville", state: "NC", priceCents: 51_500_000 },
    zillowImage,
  );
  const draftHome = await home(searchId, bea.id, "42-Saddle-Creek-Ln", {
    addressLine: "42 Saddle Creek Ln",
    city: "Salisbury",
    state: "NC",
    priceCents: 48_900_000,
  });
  const confirmedHome = await home(searchId, bea.id, "2210-Brantley-Rd", {
    addressLine: "2210 Brantley Rd",
    priceCents: 43_990_000,
  });
  const withdrawnHome = await home(searchId, bea.id, "907-Old-Mill-Ct", { addressLine: "907 Old Mill Ct" });

  const create = (homeId: string, terms: Record<string, unknown>) =>
    must(applyOfferAction(bea.id, searchId, homeId, "create", { offerPriceCents: 1, ...terms }));
  await create(sentHome, {
    offerPriceCents: 50_500_000,
    inspection: true,
    financing: true,
    appraisal: true,
    note: "Close by Dec 15 if we can. Flexible on move-in date.",
  });
  await must(applyOfferAction(bea.id, searchId, sentHome, "send"));
  await create(draftHome, { offerPriceCents: 48_000_000, inspection: true, saleOfCurrentHome: true });
  await create(confirmedHome, { offerPriceCents: 43_000_000, contingencyOther: "Radon test" });
  await must(applyOfferAction(bea.id, searchId, confirmedHome, "send"));
  await must(applyOfferAction(rae.id, searchId, confirmedHome, "acknowledge", {}));
  await create(withdrawnHome, { offerPriceCents: 40_000_000 });
  await must(applyOfferAction(bea.id, searchId, withdrawnHome, "send"));
  await must(applyOfferAction(bea.id, searchId, withdrawnHome, "withdraw"));
  mailer.sent.length = 0;
  return {
    searchId,
    buyer: bea.id,
    partner: pat.id,
    realtor: rae.id,
    family: gran.id,
    sent: sentHome,
    draft: draftHome,
    confirmed: confirmedHome,
    withdrawn: withdrawnHome,
  };
}

async function renderOffers(searchId: string) {
  return renderToStaticMarkup(
    await OffersPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
  );
}

// One article per request, keyed by the street its title links to.
function cards(html: string) {
  return new Map(
    elements(html, "article").map((card) => {
      const street = links(card.html)[0]?.name ?? "";
      return [street, card] as const;
    }),
  );
}

function buttons(html: string) {
  return elements(html, "button").map((button) => button.name);
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let ids: Ids;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    ids = await seed(mailer);
  });

  it("lists each request with the home's list price, picture, and source", async () => {
    const listed = await listSearchOffers(ids.buyer, ids.searchId);
    if (!listed.ok) throw new Error(listed.code);
    const sent = listed.offers.find((offer) => offer.homeId === ids.sent);
    expect(sent).toMatchObject({
      homeLabel: "118 Dogwood Hollow Rd",
      listPriceCents: 51_500_000,
      imageUrl: zillowImage,
      coverPhotoUrl: null,
      source: "zillow",
    });
    const withdrawn = listed.offers.find((offer) => offer.homeId === ids.withdrawn);
    expect(withdrawn?.listPriceCents).toBeNull();
  });

  // Darlene, #115: a list price hidden by the display switch reads as the home page does.
  it("shows a hidden listing list price as Not on file · Ask your agent, and keeps No list price for none", async () => {
    await getDb().update(homes).set({ fieldProvenance: { price_cents: "listing" } }).where(eq(homes.id, ids.sent));
    await getDb().update(listingSiteControls).set({ displayEnabled: false }).where(eq(listingSiteControls.siteKey, "zillow"));
    const listed = await listSearchOffers(ids.buyer, ids.searchId);
    if (!listed.ok) throw new Error(listed.code);
    expect(listed.offers.find((offer) => offer.homeId === ids.sent)).toMatchObject({ listPriceCents: null, listPriceHidden: true });
    expect(listed.offers.find((offer) => offer.homeId === ids.withdrawn)).toMatchObject({ listPriceCents: null, listPriceHidden: false });
    await signIn("buyer@example.com", mailer);
    const byStreet = cards(await renderOffers(ids.searchId));
    expect(textContent(byStreet.get("118 Dogwood Hollow Rd")!.html)).toContain("Not on file · Ask your agent");
    expect(textContent(byStreet.get("118 Dogwood Hollow Rd")!.html)).not.toContain("No list price");
    const withdrawnStreet = [...byStreet.keys()].find((street) => street !== "118 Dogwood Hollow Rd" && textContent(byStreet.get(street)!.html).includes("No list price"));
    expect(withdrawnStreet).toBeDefined();
  });

  it("shows the buyer every request with its price, terms, progress, and actions", async () => {
    await signIn("buyer@example.com", mailer);
    const html = await renderOffers(ids.searchId);
    expect(html).not.toContain('class="legacy');
    const [title] = elements(html, "h1");
    expect(title?.text).toBe("Offers");
    expect(textContent(html)).toContain(
      "Requests for Rae to write an offer. Realti never sends anything to a seller.",
    );

    const byStreet = cards(html);
    expect([...byStreet.keys()].sort()).toEqual(
      ["118 Dogwood Hollow Rd", "2210 Brantley Rd", "42 Saddle Creek Ln", "907 Old Mill Ct"].sort(),
    );

    const sent = byStreet.get("118 Dogwood Hollow Rd");
    if (!sent) throw new Error("sent card");
    expect(links(sent.html)[0]?.href).toBe(`/s/${ids.searchId}/homes/${ids.sent}`);
    expect(sent.text).toContain("Listed at $515,000");
    expect(sent.text).toContain("Waiting on Rae");
    expect(sent.text).toContain("$505,000 your price");
    expect(sent.text).toContain("Inspection Financing Appraisal");
    expect(sent.text).toContain("Close by Dec 15 if we can. Flexible on move-in date.");
    const [progress] = elements(sent.html, "ol");
    expect(progress?.attrs["aria-label"]).toBe("Request progress");
    const steps = elements(progress?.html ?? "", "li").map((step) => step.text);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatch(/^Saved [A-Z][a-z]{2} \d{1,2}$/);
    expect(steps[1]).toMatch(/^Sent to Rae [A-Z][a-z]{2} \d{1,2}$/);
    expect(steps[2]).toBe("Rae confirms Not yet");
    expect(links(sent.html)).toContainEqual({
      name: "Message Rae",
      href: `/s/${ids.searchId}/homes/${ids.sent}#comments`,
    });
    expect(buttons(sent.html)).toEqual(["Withdraw"]);

    const draft = byStreet.get("42 Saddle Creek Ln");
    if (!draft) throw new Error("draft card");
    expect(draft.text).toContain("Draft");
    expect(draft.text).toContain("$480,000 your price");
    expect(draft.text).toContain("Inspection Sale of current home");
    // The buyer reads the draft note in the second person (docs/specs/ui-overhaul.md § Copy).
    expect(draft.text).toContain("Only you and Pat can see a draft.");
    // The mockup's draft card has no progress line: nothing has happened yet.
    expect(elements(draft.html, "ol")).toHaveLength(0);
    expect(buttons(draft.html)).toEqual(["Send to Rae", "Edit"]);

    const confirmed = byStreet.get("2210 Brantley Rd");
    if (!confirmed) throw new Error("confirmed card");
    expect(confirmed.text).toContain("Confirmed by Rae");
    expect(confirmed.text).toContain("Radon test");
    const confirmedSteps = elements(elements(confirmed.html, "ol")[0]?.html ?? "", "li").map((step) => step.text);
    expect(confirmedSteps[2]).toMatch(/^Rae confirms [A-Z][a-z]{2} \d{1,2}$/);
    expect(buttons(confirmed.html)).toEqual(["Withdraw"]);

    const withdrawn = byStreet.get("907 Old Mill Ct");
    if (!withdrawn) throw new Error("withdrawn card");
    expect(withdrawn.text).toContain("Withdrawn");
    expect(withdrawn.text).toContain("No contingencies");
    expect(buttons(withdrawn.html)).toEqual([]);
    expect(html).not.toContain(">Confirm<");
  });

  it("gives the partner read-only drafts and no offer actions", async () => {
    await signIn("partner@example.com", mailer);
    const html = await renderOffers(ids.searchId);
    const byStreet = cards(html);
    expect(byStreet.size).toBe(4);
    const draft = byStreet.get("42 Saddle Creek Ln");
    expect(draft?.text).toContain("Only you and Bea can see a draft.");
    expect(buttons(draft?.html ?? "")).toEqual([]);
    const sent = byStreet.get("118 Dogwood Hollow Rd");
    expect(buttons(sent?.html ?? "")).toEqual([]);
    expect(links(sent?.html ?? "").map((link) => link.name)).toContain("Message Rae");
    expect(buttons(html)).toEqual([]);
  });

  it("shows the realtor sent requests with Confirm, and never a draft", async () => {
    await signIn("realtor@example.com", mailer);
    const html = await renderOffers(ids.searchId);
    expect(textContent(html)).toContain(
      "Requests for you to write an offer. Realti never sends anything to a seller.",
    );
    const byStreet = cards(html);
    expect(byStreet.has("42 Saddle Creek Ln")).toBe(false);
    expect(html).not.toContain("$480,000");
    const sent = byStreet.get("118 Dogwood Hollow Rd");
    expect(sent?.text).toContain("Waiting on you");
    // The price is the buyer's, so the realtor doesn't read it as theirs.
    expect(sent?.text).toContain("$505,000 requested price");
    expect(sent?.text).not.toContain("your price");
    expect(buttons(sent?.html ?? "")).toEqual(["Confirm"]);
    expect(links(sent?.html ?? "").map((link) => link.name)).toContain("Message Bea");
    expect(sent?.text).toContain("Confirming tells Bea you saw it. Nothing is sent to the seller.");
    expect(buttons(byStreet.get("2210 Brantley Rd")?.html ?? "")).toEqual([]);
    expect(html).not.toContain("Withdraw<");
  });

  it("names the realtor who confirmed when the search has two", async () => {
    const other = await insertUser("second-realtor@example.com");
    await setDisplayName(other.id, "Max Ruiz");
    await getDb().insert(memberships).values({ searchId: ids.searchId, userId: other.id, role: "realtor" });
    await must(applyOfferAction(other.id, ids.searchId, ids.sent, "acknowledge", {}));
    await signIn("buyer@example.com", mailer);
    const sent = cards(await renderOffers(ids.searchId)).get("118 Dogwood Hollow Rd");
    expect(sent?.text).toContain("Confirmed by Max");
    const steps = elements(elements(sent?.html ?? "", "ol")[0]?.html ?? "", "li").map((step) => step.text);
    expect(steps[2]).toMatch(/^Max confirms [A-Z][a-z]{2} \d{1,2}$/);
  });

  it("keeps Offers not found for family", async () => {
    await signIn("family@example.com", mailer);
    await expect(renderOffers(ids.searchId)).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("gives each role its empty state", async () => {
    await getDb().delete(offerIntents).where(eq(offerIntents.searchId, ids.searchId));
    await signIn("buyer@example.com", mailer);
    const buyerHtml = await renderOffers(ids.searchId);
    // The homes list's dashed card, as every in-page empty state is (spec § Errors, loading, not found).
    expect(buyerHtml).toMatch(/data-slot="empty-state" data-variant="card"/);
    const buyer = textContent(buyerHtml);
    expect(buyer).toContain("No offer requests yet");
    expect(buyer).toContain("Open a home and choose Ask Rae to write an offer.");
    await signIn("partner@example.com", mailer);
    expect(textContent(await renderOffers(ids.searchId))).toContain(
      "Open a home and choose Ask Rae to write an offer.",
    );
    await signIn("realtor@example.com", mailer);
    const realtor = textContent(await renderOffers(ids.searchId));
    expect(realtor).toContain("When Bea asks you to write an offer, it shows up here.");

    // With no realtor, a request can't go anywhere: the buyer is asked to invite one.
    await getDb().delete(memberships).where(eq(memberships.userId, ids.realtor));
    await signIn("buyer@example.com", mailer);
    const aloneHtml = await renderOffers(ids.searchId);
    const alone = textContent(aloneHtml);
    expect(alone).toContain("Requests for your buyer's agent to write an offer.");
    expect(alone).toContain("Invite your buyer's agent to send offer requests.");
    expect(alone).not.toContain("Open a home and choose");
    expect(links(aloneHtml)).toContainEqual({ name: "Invite buyer's agent", href: `/s/${ids.searchId}/members?invite=realtor` });
    await signIn("partner@example.com", mailer);
    expect(textContent(await renderOffers(ids.searchId))).toContain("Bea can invite your buyer's agent from People.");
  });

  it("sends, confirms, and withdraws through actions that return results", async () => {
    await signIn("buyer@example.com", mailer);
    const before = mailer.sent.length;
    expect(await sendOfferAction(ids.searchId, ids.draft)).toEqual({ ok: true, emailDelivered: true });
    expect(mailer.sent.slice(before).map((mail) => mail.to)).toEqual(["realtor@example.com"]);
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${ids.searchId}`, "layout");
    expect(await sendOfferAction(ids.searchId, ids.draft)).toEqual({ ok: false, code: "illegal_transition" });

    await signIn("partner@example.com", mailer);
    expect(await withdrawOfferAction(ids.searchId, ids.draft)).toEqual({ ok: false, code: "forbidden" });

    await signIn("realtor@example.com", mailer);
    expect(await confirmOfferAction(ids.searchId, ids.draft)).toEqual({ ok: true, emailDelivered: true });
    const [row] = await getDb().select().from(offerIntents).where(eq(offerIntents.homeId, ids.draft));
    expect(row?.status).toBe("acknowledged");

    await signIn("buyer@example.com", mailer);
    expect(await confirmOfferAction(ids.searchId, ids.sent)).toEqual({ ok: false, code: "forbidden" });
    expect(await withdrawOfferAction(ids.searchId, ids.draft)).toEqual({ ok: true, emailDelivered: true });
    expect(await withdrawOfferAction("not-a-search", ids.draft)).toEqual({ ok: false, code: "not_found" });
  });

  it("saves a draft's terms, keeps what was typed on an error, and deletes a draft", async () => {
    await signIn("buyer@example.com", mailer);
    const form = new FormData();
    form.set("searchId", ids.searchId);
    form.set("homeId", ids.draft);
    form.set("offerPrice", "$47,250");
    form.set("financing", "on");
    form.set("contingencyOther", "Well test");
    form.set("note", "Ask about the barn.");
    expect(await saveDraftAction(null, form)).toEqual({ ok: true });
    const [saved] = await getDb().select().from(offerIntents).where(eq(offerIntents.homeId, ids.draft));
    expect(saved).toMatchObject({
      offerPriceCents: 4_725_000,
      inspection: false,
      financing: true,
      saleOfCurrentHome: false,
      contingencyOther: "Well test",
      note: "Ask about the barn.",
      status: "draft",
    });

    form.set("offerPrice", "a lot");
    expect(await saveDraftAction(null, form)).toEqual({ ok: false, code: "validation", field: "offerPrice" });

    await signIn("partner@example.com", mailer);
    form.set("offerPrice", "1");
    expect(await saveDraftAction(null, form)).toEqual({ ok: false, code: "forbidden" });

    await signIn("buyer@example.com", mailer);
    expect(await deleteDraftAction(ids.searchId, ids.sent)).toEqual({ ok: false, code: "immutable" });
    expect(await deleteDraftAction(ids.searchId, ids.draft)).toEqual({ ok: true });
    expect(await getDb().select().from(offerIntents).where(eq(offerIntents.homeId, ids.draft))).toEqual([]);
    const [kept] = await getDb().select().from(homes).where(eq(homes.id, ids.draft));
    expect(kept?.id).toBe(ids.draft);
  });
});
