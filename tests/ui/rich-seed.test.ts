import { beforeEach, describe, expect, it } from "vitest";
import { getHome, listHomes, type HomeListItem } from "../../lib/homes/commands";
import { listSearchOffers } from "../../lib/offers/read";
import { sessionCookieName } from "../../lib/session-cookie";
import { resetApp } from "../helpers/db";
import { seedRichHousehold } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

function byStreet(homes: HomeListItem[]) {
  return Object.fromEntries(homes.map((home) => [home.addressLine, home]));
}

const voterNames = (home: HomeListItem | undefined) => home?.voters.map((voter) => `${voter.name} ${voter.vote}`);

describe("docs/specs/ui-overhaul.md", () => {
  let rich: Rich;

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
  });

  it("seeds the four mockup homes, scored, with images on three", async () => {
    const listed = await listHomes(rich.users.buyer, rich.searchId);
    if (!listed.ok) throw new Error(listed.code);
    expect(listed.homes).toHaveLength(4);
    const homes = byStreet(listed.homes);
    const dogwood = homes["118 Dogwood Hollow Rd"];
    const saddle = homes["42 Saddle Creek Ln"];
    const brantley = homes["2210 Brantley Rd"];
    const mill = homes["907 Old Mill Ct"];

    expect([dogwood?.id, saddle?.id, brantley?.id, mill?.id]).toEqual([
      rich.homes.dogwood,
      rich.homes.saddle,
      rich.homes.brantley,
      rich.homes.mill,
    ]);
    expect([dogwood?.pile, saddle?.pile, brantley?.pile, mill?.pile]).toEqual(["worth", "check", "worth", "ruled"]);
    expect(dogwood?.fit).toEqual({ pass: 7, fail: 0, unknown: 0, total: 7 });
    expect(saddle?.fit).toEqual({ pass: 6, fail: 0, unknown: 1, total: 7 });
    expect(brantley?.fit).toEqual({ pass: 7, fail: 0, unknown: 0, total: 7 });
    expect(mill?.fit).toEqual({ pass: 5, fail: 1, unknown: 1, total: 7 });
    expect(mill?.missLabel).toBe("Lot is under 1 acre");

    // Two zillowstatic images, a Redfin one, and one home with none.
    expect(dogwood?.imageUrl).toBe(rich.images.dogwood);
    expect(brantley?.imageUrl).toBe(rich.images.brantley);
    expect(saddle?.imageUrl).toBe(rich.images.saddle);
    expect(mill?.imageUrl).toBeNull();
    expect(rich.images.dogwood).toMatch(/^https:\/\/photos\.zillowstatic\.com\//);
    expect(rich.images.brantley).toMatch(/^https:\/\/photos\.zillowstatic\.com\//);
    expect([dogwood?.source, saddle?.source, brantley?.source, mill?.source]).toEqual([
      "zillow",
      "redfin",
      "zillow",
      "realtor",
    ]);
    expect(dogwood).toMatchObject({ priceCents: 51_500_000, beds: 4, baths: 3, sqft: 3180, lotSqft: 91_476 });
  });

  // docs/specs/listing-gallery.md § Testing: rich galleries for the cards, the mosaic, and the viewer.
  it("seeds listing galleries: Dogwood with 6 photos, Brantley with 13, Saddle Creek with 1", async () => {
    const listed = await listHomes(rich.users.buyer, rich.searchId);
    if (!listed.ok) throw new Error(listed.code);
    const homes = byStreet(listed.homes);
    expect(homes["118 Dogwood Hollow Rd"]).toMatchObject({ listingPhotoCount: 6, listingPhotoUrls: rich.galleries.dogwood });
    expect(homes["2210 Brantley Rd"]).toMatchObject({
      listingPhotoCount: 13,
      listingPhotoUrls: rich.galleries.brantley.slice(0, 12),
    });
    expect(homes["42 Saddle Creek Ln"]).toMatchObject({ listingPhotoCount: 1, listingPhotoUrls: [rich.images.saddle] });
    expect(homes["907 Old Mill Ct"]).toMatchObject({ listingPhotoCount: 0, missingListingPhotos: true });
    expect(rich.galleries.dogwood[0]).toBe(rich.images.dogwood);
    expect(rich.galleries.brantley[0]).toBe(rich.images.brantley);
    expect(new Set(rich.galleries.brantley).size).toBe(13);
    const detail = await getHome(rich.users.buyer, rich.searchId, rich.homes.brantley);
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.home.listingPhotoUrls).toEqual(rich.galleries.brantley);
  });

  it("matches the mockup votes, comments, and turns", async () => {
    const listed = await listHomes(rich.users.buyer, rich.searchId);
    if (!listed.ok) throw new Error(listed.code);
    const homes = byStreet(listed.homes);
    expect(voterNames(homes["118 Dogwood Hollow Rd"])).toEqual(["Bea yes", "Pat yes", "Rae maybe"]);
    expect(voterNames(homes["42 Saddle Creek Ln"])).toEqual(["Pat maybe", "Rae yes"]);
    expect(voterNames(homes["2210 Brantley Rd"])).toEqual([]);
    expect(voterNames(homes["907 Old Mill Ct"])).toEqual(["Bea no", "Pat maybe"]);
    expect(
      ["118 Dogwood Hollow Rd", "42 Saddle Creek Ln", "2210 Brantley Rd", "907 Old Mill Ct"].map(
        (street) => homes[street]?.commentCount,
      ),
    ).toEqual([4, 1, 0, 2]);
    // Added on different days, newest first: Brantley, Saddle Creek, Dogwood, Old Mill.
    expect(listed.homes.map((home) => home.id)).toEqual([
      rich.homes.brantley,
      rich.homes.saddle,
      rich.homes.dogwood,
      rich.homes.mill,
    ]);
    // Your turn for Bea: the two homes she hasn't voted on.
    expect(listed.homes.filter((home) => home.myVote == null).map((home) => home.addressLine).sort()).toEqual([
      "2210 Brantley Rd",
      "42 Saddle Creek Ln",
    ]);
  });

  it("adds household notes the realtor and family can't see", async () => {
    const buyerView = await getHome(rich.users.buyer, rich.searchId, rich.homes.dogwood);
    const realtorView = await getHome(rich.users.realtor, rich.searchId, rich.homes.dogwood);
    const familyView = await getHome(rich.users.family, rich.searchId, rich.homes.dogwood);
    if (!buyerView.ok || !realtorView.ok || !familyView.ok) throw new Error("home");
    expect(buyerView.home.householdNotes).toHaveLength(2);
    expect(realtorView.home.householdNotes).toBeUndefined();
    expect(familyView.home.householdNotes).toBeUndefined();
    expect(buyerView.home.comments).toHaveLength(4);
    expect(buyerView.home.myVote?.note).toBe("The barn could be Pat's shop. Porch faces west.");
  });

  it("has one draft and one sent offer request, the sent one waiting on Rae", async () => {
    const offers = await listSearchOffers(rich.users.buyer, rich.searchId);
    if (!offers.ok) throw new Error(offers.code);
    const statuses = Object.fromEntries(offers.offers.map((offer) => [offer.homeId, offer.status]));
    expect(statuses).toEqual({ [rich.homes.dogwood]: "sent", [rich.homes.saddle]: "draft" });
    expect(rich.offers).toEqual({
      sent: offers.offers.find((offer) => offer.status === "sent")?.id,
      draft: offers.offers.find((offer) => offer.status === "draft")?.id,
    });

    const realtor = await listHomes(rich.users.realtor, rich.searchId);
    if (!realtor.ok) throw new Error(realtor.code);
    expect(realtor.homes.filter((home) => home.waitingOnRealtor).map((home) => home.id)).toEqual([rich.homes.dogwood]);
    const buyer = await listHomes(rich.users.buyer, rich.searchId);
    if (!buyer.ok) throw new Error(buyer.code);
    // A sent request keeps the home; the rest can be removed.
    expect(buyer.homes.filter((home) => !home.canRemove).map((home) => home.id)).toEqual([rich.homes.dogwood]);
  });

  it("returns a signed session cookie for every role", () => {
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      expect(rich.cookies[role].name).toBe(sessionCookieName);
      expect(rich.cookies[role].value).toMatch(/^[0-9a-f]{64}\..+/);
      expect(rich.users[role]).toBeTruthy();
    }
  });
});
