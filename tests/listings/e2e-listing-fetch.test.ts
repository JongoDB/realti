import { describe, expect, it } from "vitest";
import { e2eListingFetch, e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { readListing } from "../../lib/listings/read-listing";

// The listing pages the Playwright dev server reads instead of the listing sites
// (tests/ui/add-home.spec.ts), checked against the real read.
describe("docs/specs/ui-overhaul.md", () => {
  it("reads the test pages as a match, a second match, a refusal, and a different home, offline", async () => {
    const [read, second, blocked, different] = await Promise.all([
      readListing(e2eListings.read, e2eListingFetch),
      readListing(e2eListings.second, e2eListingFetch),
      readListing(e2eListings.blocked, e2eListingFetch),
      readListing(e2eListings.different, e2eListingFetch),
    ]);
    expect(read).toMatchObject({
      ok: true,
      fetched: true,
      imageUrl: e2eListings.readImage,
      photoUrls: e2eListings.readPhotos,
      facts: {
        addressLine: "2210 Brantley Rd",
        city: "China Grove",
        state: "NC",
        zip: "28023",
        priceCents: 43_990_000,
        beds: 3,
        baths: 2,
        sqft: 1860,
        lotSqft: 52_272,
        propertyType: "single_family",
        status: "active",
      },
    });
    expect(second).toMatchObject({ ok: true, fetched: true, imageUrl: e2eListings.secondImage, photoUrls: [e2eListings.secondImage] });
    expect(blocked).toMatchObject({
      ok: true,
      fetched: true,
      notice: "The listing site did not return the page. The address is from the link.",
      facts: { addressLine: "220 Ketner Farm Rd", city: "China Grove" },
      photoUrls: [],
    });
    expect(different).toEqual({ ok: true, fetched: false, message: "The listing site did not return the page." });
  });
});
