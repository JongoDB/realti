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
    expect(html).toContain("1 of 1 extras");
    expect(html).toContain("Acres 2");
    expect(html).toContain("View on Zillow");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("<details>");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Beds at least 3");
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

  it("shows the unsaved brief to the buyer and a read-only empty brief to the partner", async () => {
    await signIn("buyer@example.com", mailer);
    const buyerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buyerHtml).toContain("<h1>Brief</h1>");
    expect(buyerHtml).toContain("The brief is not saved yet.");
    expect(buyerHtml).toContain(">Save brief</button>");

    await signIn("partner@example.com", mailer);
    const partnerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(partnerHtml).toContain("No brief saved yet.");
    expect(partnerHtml).not.toContain(">Save brief</button>");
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
    expect(await previewListingAction(searchId, "https://www.zillow.com/homedetails/1")).toMatchObject({
      ok: false,
      code: "forbidden",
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
    expect(loaded.home.brief).toBeNull();
  });
});
