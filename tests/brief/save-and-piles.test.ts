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
import { buttonNames as buttons, elements, textContent } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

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
    expect(html.indexOf("Worth a look")).toBeGreaterThan(-1);
    expect(html.indexOf("Worth a look")).toBeLessThan(html.indexOf("Check these"));
    expect(html.indexOf("Check these")).toBeLessThan(html.indexOf("Ruled out"));
    expect(html).toContain("215 Valley St");
    expect(html).toContain("Oakland");
    expect(html).toContain("2 of 2");
    expect(html).toContain('class="meter"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("1 of 1 extras");
    expect(html).toContain("Acres 2");
    expect(html).toContain("View on Zillow");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("<h2>Ruled out</h2>");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Beds at least 3");
    expect(html).toContain('class="miss"');
    expect(html).toContain('class="listing"');
    expect(html).toContain('class="home ruled"');
    expect(html).toContain("Open home");
    expect(html).toContain("Copy address");
    expect(html).toContain('popover="auto"');
    expect(html).not.toContain('role="menu"');
    expect(html).toContain("12 Ridge Rd");
    expect(html).toContain("9 Highway Ln");

    if (!ruled.ok) return;
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: ruled.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(detail).toContain("Rules it out");
    expect(detail).toContain('class="miss"');
    expect(detail).toContain('class="listing"');
    expect(detail).toContain("Still unknown");
    expect(detail.indexOf("<h1>")).toBeLessThan(detail.indexOf("Facts you entered"));

    if (!worth.ok) return;
    const passing = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: worth.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(passing).toContain("Passes");
    expect(passing).not.toContain("Rules it out");
  });

  it("shows the unsaved starter brief to the buyer as controls and to the partner as sentences", async () => {
    await signIn("buyer@example.com", mailer);
    const buyerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // docs/specs/ui-overhaul.md § Brief replaces the stepper form; the rules and who can save stay.
    expect(elements(buyerHtml, "main")[0]?.attrs.class).not.toContain("legacy");
    expect(elements(buyerHtml, "h1").map((heading) => heading.text)).toEqual(["Brief"]);
    expect(textContent(buyerHtml)).toContain("What the household needs. Every home is scored against these rules.");
    // The starter scores every home before it is saved, so Save brief stays on offer until it is.
    expect(textContent(buyerHtml)).toContain("This brief isn't saved yet");
    const names = buttons(buyerHtml);
    expect(names).toContain("Save brief");
    expect(names).not.toContain("Discard");
    expect(names).toContain("Minimum No min");
    expect(names).toContain("Maximum $600,000");
    expect(names).toContain("Living area 1,700 sqft min");
    expect(names).toContain("Living area No max max");
    expect(names).toContain("Lot 1 acre min");
    const all = elements(buyerHtml, "button");
    const checked = all.filter((item) => item.attrs.role === "radio" && item.attrs["aria-checked"] === "true");
    expect(checked.map((item) => item.name)).toEqual(["3+", "2+", "2+"]);
    const pressed = (name: string) => all.find((item) => item.name === name)?.attrs["aria-pressed"];
    for (const name of ["Single family", "Condo", "Townhouse", "Multi-family", "Land", "Other"]) {
      expect(pressed(name), name).toBe("true");
    }
    expect(pressed("Manufactured")).toBe("false");
    for (const name of ["For sale", "Pending", "Contingent", "Sold", "Off market", "Not sure"]) {
      expect(pressed(name), name).toBe("false");
    }
    expect(buyerHtml).toMatch(/<input\b[^>]*placeholder="Add a city"/);
    expect(buyerHtml).toMatch(/<input\b[^>]*placeholder="Add a state"/);
    expect(buyerHtml).toMatch(/<input\b[^>]*placeholder="Add a ZIP code"/);
    const switches = all.filter((item) => item.attrs.role === "switch");
    expect(switches).toHaveLength(12);
    expect(switches.every((item) => item.attrs["aria-checked"] === "false")).toBe(true);
    expect(textContent(buyerHtml)).toContain("Must have");
    expect(textContent(buyerHtml)).toContain("Quiet road");
    expect(textContent(buyerHtml)).toContain("Nice to have");
    expect(names.find((name) => name.startsWith("More rules"))).toBe(
      "More rules Year built, HOA, taxes, stories, parking, and more",
    );
    expect(buyerHtml).not.toContain('class="stepper"');
    expect(buyerHtml).not.toMatch(/<fieldset\b[^>]*disabled/);

    await signIn("partner@example.com", mailer);
    const partnerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    const partnerText = textContent(partnerHtml);
    expect(partnerText).toContain("Only the buyer can change the brief.");
    expect(partnerText).not.toContain("isn't saved yet");
    // The same starter rules, as sentences, with no controls at all (not disabled ones).
    expect(buttons(partnerHtml)).toEqual([]);
    expect(partnerHtml).not.toContain("<input");
    expect(partnerHtml).not.toContain("disabled");
    for (const sentence of [
      "Price at most $600,000",
      "Beds at least 3",
      "Baths at least 2",
      "Garage at least 2 stalls",
      "Living area at least 1,700 sqft",
      "Lot at least 1 acre",
      "Home type is Single family, Condo, Townhouse, Multi-family, Land, or Other",
      "Any status",
      "Anywhere",
    ]) {
      expect(partnerText, sentence).toContain(sentence);
    }
    expect(partnerText).not.toContain("Manufactured");
    expect(partnerText).not.toContain("Neighbors none or minimal");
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
    expect(html).toContain("Ruled out");
    expect(html).toContain("227 S Hague Ave");
    expect(html).toContain("Lot at least 1 acre");
    expect(html).toContain("Living area at least 1,700 sqft");
    expect(html).toContain("Baths at least 2");
    expect(html).toContain('class="miss"');
    expect(html).toContain('class="rules"');
    expect(html).toContain('class="home ruled"');
    expect(html).toContain('class="listing"');
    expect(html).toContain("View on Zillow");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("<h2>Ruled out</h2>");

    if (!saved.ok) return;
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(detail).toContain('class="miss"');
    expect(detail).toContain("Lot at least 1 acre");
    expect(detail).not.toContain(">Stories ");
    expect(detail).toContain("Rules it out");
    expect(detail).toContain("Still unknown");
    expect(detail).toContain('class="listing"');
    expect(detail.indexOf("View on Zillow")).toBeLessThan(detail.indexOf("You haven't voted"));
  });

  it("asks to read one listing on the add form, and refuses a preview without access", async () => {
    await signIn("buyer@example.com", mailer);
    const add = renderToStaticMarkup(
      await AddHomePage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(add).toContain("Read this listing");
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
