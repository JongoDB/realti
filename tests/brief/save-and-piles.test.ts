import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import AddHomePage from "../../app/s/[searchId]/homes/new/page";
import { previewListingAction } from "../../app/s/[searchId]/homes/actions";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import SearchPage from "../../app/s/[searchId]/page";
import { saveBrief } from "../../lib/brief/commands";
import { blankBrief } from "../../lib/brief/model";
import { getDb } from "../../lib/db/client";
import { memberships, searches } from "../../lib/db/schema";
import { getHome, saveHome, updateHome } from "../../lib/homes/commands";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { buttonNames as buttons, elements, textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

// The home page's Fits your brief card, as text.
function fitText(html: string) {
  const card = elements(html, "section").find((section) => section.text.startsWith("Fits your brief"));
  if (!card) throw new Error("no fit card");
  return card.text;
}

describe("docs/specs/buyer-brief.md", () => {
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let strangerId: string;
  let searchId: string;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    const reset = await resetApp();
    mailer = reset.mailer;
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const stranger = await insertUser("stranger@example.com");
    const created = await createSearch(buyer.id, "Hill search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    realtorId = realtor.id;
    strangerId = stranger.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
    ]);
  });

  it("does not seed a brief when a search is created, and a partner cannot save one", async () => {
    const [row] = await getDb().select({ brief: searches.brief }).from(searches).where(eq(searches.id, searchId));
    expect(row?.brief).toBeNull();

    expect(await saveBrief(partnerId, searchId, { ...blankBrief, minBeds: 3 })).toMatchObject({
      ok: false,
      code: "forbidden",
    });
    expect(await saveBrief(buyerId, searchId, { ...blankBrief, minBeds: 3 })).toEqual({ ok: true });
  });

  it("groups homes into worth, check, and ruled out once the buyer saves a brief", async () => {
    expect(
      await saveBrief(buyerId, searchId, { ...blankBrief, minBeds: 3, quietRoad: true, bonusOutbuilding: true }),
    ).toEqual({ ok: true });
    const worth = await saveHome(buyerId, searchId, {
      url: "https://www.zillow.com/homedetails/215-Valley-St-Oakland-CA-94611/15067794_zpid/",
      facts: {
        addressLine: "215 Valley St",
        city: "Oakland",
        beds: 3,
        lotSqft: 87120,
        priceCents: 50_000_000,
        traits: { road: "quiet", outbuilding: true },
      },
    });
    const check = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/check",
      facts: { addressLine: "12 Ridge Rd", city: "Checktown", beds: 4, traits: {} },
    });
    const ruled = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/ruled",
      facts: { addressLine: "9 Highway Ln", city: "Ruledown", beds: 2, traits: {} },
    });
    expect(worth.ok && check.ok && ruled.ok).toBe(true);

    await signIn("buyer@example.com", mailer);
    const html = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // The piles are chips with counts, and each card shows its fit (docs/specs/ui-overhaul.md).
    const pileChips = elements(html, "button")
      .filter((button) => button.attrs["data-slot"] === "pile-chip")
      .map((button) => button.name);
    expect(pileChips).toEqual(["All 3", "Your turn 3", "Worth a look 1", "Check these 1", "Ruled out 1"]);
    const cards = elements(html, "article");
    expect(cards.map((card) => card.attrs["aria-label"])).toEqual(["215 Valley St", "12 Ridge Rd", "9 Highway Ln"]);
    const [valley, ridge, highway] = cards;
    expect(valley?.text).toContain("Oakland");
    expect(valley?.text).toContain("2 of 2 fit");
    expect(valley?.text).toContain("2 ac");
    expect(valley?.html).toContain('aria-hidden="true"');
    expect(ridge?.text).toContain("1 of 2 fit");
    expect(highway?.text).toContain("Misses 1 of 2");
    expect(highway?.text).toContain("Fewer than 3 beds");
    expect(highway?.text).toContain("Ruled out: fewer than 3 beds");
    expect(buttons(highway?.html ?? "")).toContain("More actions for 9 Highway Ln");
    expect(html).not.toContain("<details");

    const ruledOnly = renderToStaticMarkup(
      await SearchPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({ view: "ruled" }) }),
    );
    expect(elements(ruledOnly, "article").map((card) => card.attrs["aria-label"])).toEqual(["9 Highway Ln"]);

    if (!ruled.ok) return;
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: ruled.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // docs/specs/ui-overhaul.md § Home detail: failed rules first, then unknown, then passed.
    const ruledFit = fitText(detail);
    expect(ruledFit).toContain("Fits your brief 0 of 2");
    expect(ruledFit).toContain("Doesn't fit: 3 or more beds 2");
    expect(ruledFit).toContain("Not known yet: On a quiet road");
    expect(ruledFit.indexOf("3 or more beds")).toBeLessThan(ruledFit.indexOf("On a quiet road"));
    expect(ruledFit).toContain("0 of 1 extras.");
    const listing = elements(detail, "a").find((link) => link.name === "Open on example.com");
    expect(listing?.attrs).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    expect(detail.indexOf("<h1")).toBeLessThan(detail.indexOf(">Facts</h2>"));

    if (!worth.ok) return;
    const passing = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: worth.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(fitText(passing)).toContain("Fits your brief 2 of 2");
    expect(fitText(passing)).toContain("Fits: 3 or more beds 3");
    expect(fitText(passing)).toContain("1 of 1 extras: Outbuilding.");
    expect(fitText(passing)).not.toContain("Doesn't fit");
  });

  it("shows the unsaved brief to the buyer and the same starter rules to the partner", async () => {
    await signIn("buyer@example.com", mailer);
    const buyerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    const sentence = "These rules score every home. Save brief after you change them.";
    expect(buyerHtml).toContain("<h1>Brief</h1>");
    expect(buyerHtml).toContain(sentence);
    expect(buyerHtml).not.toContain("The brief is not saved yet.");
    expect(buyerHtml.indexOf("<form")).toBeLessThan(buyerHtml.indexOf(sentence));
    expect(buyerHtml.indexOf(sentence)).toBeLessThan(buyerHtml.indexOf(">Save brief</button>"));
    expect(buyerHtml).toContain(">Save brief</button>");
    expect(buyerHtml).toContain('class="stepper"');
    expect(buyerHtml).toContain('placeholder="Any"');
    expect(buyerHtml).toContain(">Size and price<");
    expect(buyerHtml).toContain(">Home type<");
    expect(buyerHtml).toContain(">Listing status<");
    expect(buyerHtml).toContain(">Place<");
    expect(buyerHtml).toContain(">From the listing<");
    expect(buyerHtml).toContain('name="cities"');
    expect(buyerHtml).toContain('name="states"');
    expect(buyerHtml).toContain('name="zips"');
    expect(buyerHtml).toContain("Separate cities with commas.");
    expect(buyerHtml).toContain('name="minYear"');
    expect(buyerHtml).toContain('name="maxHoa"');
    expect(buyerHtml).toContain('name="maxTax"');
    expect(buyerHtml).not.toContain(">More rules<");
    expect(buyerHtml).not.toContain(">Has to be<");
    expect(buyerHtml).not.toContain("Neighbors none or minimal");
    expect(buyerHtml).toContain('name="minAcres"');
    expect(buyerHtml).toContain('name="maxAcres"');
    expect(buyerHtml).toContain('name="maxBeds"');
    expect(buyerHtml).toContain('name="maxSqft"');
    expect(buyerHtml).toContain('name="minPricePerSqft"');
    expect(buyerHtml).toContain('name="maxPricePerSqft"');
    expect(buyerHtml).toContain('name="minParking"');
    expect(buyerHtml).toContain('name="maxParking"');
    expect(buyerHtml).toContain('name="maxGarageStalls"');
    expect(buyerHtml).toContain("0 on a garage or parking maximum means none.");
    expect(buyerHtml).toContain('name="minStories"');
    expect(buyerHtml).toContain('name="maxStories"');
    expect(buyerHtml).toContain("Stories is how many floors the home has.");
    expect(buyerHtml).toContain("Price per sqft is the price divided by living area.");
    expect(buyerHtml).toContain('name="maxPrice"');
    expect(buyerHtml).toContain('name="minPrice"');
    expect(buyerHtml).toContain('name="allowType"');
    expect(buyerHtml).toContain('value="manufactured"');
    expect(buyerHtml).toContain('value="single_family"');
    expect(buyerHtml).not.toContain("Not a manufactured home");
    expect(buyerHtml).toContain('type="checkbox"');
    const manufactured = buyerHtml.match(/<input\b[^>]*value="manufactured"[^>]*>/)?.[0] ?? "";
    const singleFamily = buyerHtml.match(/<input\b[^>]*value="single_family"[^>]*>/)?.[0] ?? "";
    expect(manufactured).not.toMatch(/\bchecked\b/);
    expect(singleFamily).toMatch(/\bchecked\b/);

    await signIn("partner@example.com", mailer);
    const partnerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(partnerHtml).toContain("These rules score every home.");
    expect(partnerHtml).not.toContain("Save brief after");
    expect(partnerHtml).not.toContain(">Save brief</button>");
    expect(partnerHtml).toContain(">Size and price<");
    expect(partnerHtml).toContain(">Home type<");
    expect(partnerHtml).toContain(">Place<");
    expect(partnerHtml).toContain("Stories at least");
    expect(partnerHtml).toContain("Parking spaces at most");
    expect(partnerHtml).toContain("Price per sqft at least");
    expect(partnerHtml).toContain('class="stepper"');
    expect(partnerHtml).toMatch(/<fieldset\b[^>]*disabled/);
    const partnerManufactured = partnerHtml.match(/<input\b[^>]*value="manufactured"[^>]*>/)?.[0] ?? "";
    const partnerSingle = partnerHtml.match(/<input\b[^>]*value="single_family"[^>]*>/)?.[0] ?? "";
    expect(partnerManufactured).not.toMatch(/\bchecked\b/);
    expect(partnerSingle).toMatch(/\bchecked\b/);
    const acres = partnerHtml.match(/<input\b[^>]*id="minAcres"[^>]*>/)?.[0] ?? "";
    expect(acres).toContain('value="1"');
    expect(partnerHtml).not.toContain("Not a manufactured home");
    expect(partnerHtml).not.toContain("Neighbors none or minimal");
    expect(partnerHtml).not.toContain(">Has to be<");
    expect(partnerHtml).not.toContain("No brief saved yet.");
  });

  it("docs/specs/decision-room.md scores the starter brief and highlights a miss before Save brief", async () => {
    const saved = await saveHome(buyerId, searchId, {
      url: "https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/",
      facts: {
        addressLine: "227 S Hague Ave",
        city: "Columbus",
        beds: 3,
        baths: 1,
        sqft: 1219,
        lotSqft: 4356,
        priceCents: 16_490_000,
        propertyType: "single_family",
      },
    });
    expect(saved.ok).toBe(true);
    const [row] = await getDb().select({ brief: searches.brief }).from(searches).where(eq(searches.id, searchId));
    expect(row?.brief).toBeNull();

    await signIn("buyer@example.com", mailer);
    const html = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // The starter brief still scores the home page, but the list waits for a saved brief: no
    // pile chips, no fit, and no ruled-out line (docs/specs/ui-overhaul.md § Homes list).
    const pileChips = elements(html, "button")
      .filter((button) => button.attrs["data-slot"] === "pile-chip")
      .map((button) => button.name);
    expect(pileChips).toEqual(["All 1", "Your turn 1"]);
    const hague = elements(html, "article")[0];
    expect(hague?.attrs["aria-label"]).toBe("227 S Hague Ave");
    expect(hague?.text).not.toContain("Lot is under");
    expect(hague?.text).not.toMatch(/of \d+ fit|Misses/);
    expect(hague?.text).toContain("$164,900");

    if (!saved.ok) return;
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    const starterFit = fitText(detail);
    expect(starterFit).toContain("Fits your brief 3 of 7");
    expect(starterFit).toContain("Doesn't fit: Lot of 1 acre or more 0.1 ac");
    expect(starterFit).toContain("Doesn't fit: 2 or more baths 1");
    expect(starterFit).toContain("Doesn't fit: 1,700 sqft or more 1,219");
    expect(starterFit).toContain("Not known yet: 2-car garage or more");
    expect(starterFit).not.toContain("stories");
    expect(starterFit.indexOf("Doesn't fit")).toBeLessThan(starterFit.indexOf("Not known yet"));
    expect(textContent(detail).indexOf("Open on Zillow")).toBeLessThan(textContent(detail).indexOf("Your vote"));
  });

  it("reads one pasted listing on the add form, and refuses a preview without access", async () => {
    await signIn("buyer@example.com", mailer);
    const add = renderToStaticMarkup(await AddHomePage({ params: Promise.resolve({ searchId }) }));
    // docs/specs/ui-overhaul.md § Add home: one link field, read as it is pasted, with no button.
    expect(add).toContain('<label for="listing-link"');
    expect(add).not.toContain("Read this listing");
    expect(add).not.toContain("Import");
    expect(add).not.toContain("Loading");
    expect(add).not.toContain("Fetching");

    setTestRequestHeaders(new Headers());
    expect(await previewListingAction(searchId, "https://www.zillow.com/homedetails/1")).toMatchObject({
      ok: false,
      code: "unauthenticated",
    });

    await signIn("realtor@example.com", mailer);
    expect(await previewListingAction(searchId, "https://example.com/listing/1")).toEqual({
      ok: true,
      fetched: false,
      message: "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com.",
    });

    await signIn("stranger@example.com", mailer);
    expect(await previewListingAction(searchId, "https://www.zillow.com/homedetails/1")).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(strangerId).toBeTruthy();
  });

  it("keeps trait facts when a later edit does not send them", async () => {
    const saved = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/traits",
      facts: { beds: 3, traits: { road: "quiet", garageStalls: 2 } },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const updated = await updateHome(buyerId, searchId, saved.homeId, { city: "Oakland" });
    expect(updated.ok).toBe(true);
    const loaded = await getHome(buyerId, searchId, saved.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.traits).toMatchObject({ road: "quiet", garageStalls: 2 });
    expect(loaded.home.facts.city).toBe("Oakland");
    expect(loaded.home.brief?.pile).toBe("check");
    expect(loaded.home.brief?.rules.some((rule) => rule.result === "fail")).toBe(false);
  });
});
