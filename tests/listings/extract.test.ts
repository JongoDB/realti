import { describe, expect, it } from "vitest";
import { extractListing } from "../../lib/listings/extract";

function page(body: string, description?: string) {
  const meta = description ? `<meta name="description" content="${description}">` : "";
  return `<!doctype html><html><head>${meta}</head><body>${body}</body></html>`;
}

function jsonLd(value: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
}

const description = [
  "3 bed 2 bath 1,800 sqft on 2 acres.",
  "Listed at $599,000.",
  "Forced air, crawl space, 2-car garage.",
  "No HOA, no subdivision, outside city limits.",
  "No carpet. Quiet dead-end road. No neighbors.",
  "A barn, fenced yard, finished basement, and appliances included.",
].join(" ");

describe("docs/specs/buyer-brief.md", () => {
  it("reads structured listing facts and marks description matches as uncertain", () => {
    const extracted = extractListing(
      page(
        jsonLd({
          "@type": "SingleFamilyResidence",
          address: {
            streetAddress: "215 Valley St",
            addressLocality: "Oakland",
            addressRegion: "CA",
            postalCode: "94611",
          },
          floorSize: { value: 1800, unitCode: "FTK" },
          numberOfBedrooms: 4,
          numberOfBathroomsTotal: 2,
          offers: { "@type": "Offer", price: 610000 },
          description,
        }),
      ),
    );

    expect(extracted.facts).toMatchObject({
      addressLine: "215 Valley St",
      city: "Oakland",
      state: "CA",
      zip: "94611",
      sqft: 1800,
      beds: 4,
      baths: 2,
      priceCents: 61_000_000,
      lotSqft: 87120,
    });
    expect(extracted.traits).toMatchObject({
      hvac: "forced_air",
      foundation: "basement",
      garageStalls: 2,
      hoa: "none",
      subdivision: false,
      jurisdiction: "outside_city",
      carpet: "none",
      road: "quiet",
      neighbors: "none",
      outbuilding: true,
      fenced: true,
      finishedBasement: true,
      appliances: true,
    });
    expect(extracted.uncertain).not.toContain("Beds");
    expect(extracted.uncertain).not.toContain("Price");
    expect(extracted.uncertain).toContain("Heat and cool");
    expect(extracted.uncertain).toContain("Lot");
    expect(extracted.missing).toEqual([]);
  });

  it("does not infer neighbors from the word alone, and a highway mention beats a quiet one", () => {
    const neighbors = extractListing(page("", "Private home with neighbors nearby."));
    expect(neighbors.traits.neighbors).toBeUndefined();

    const road = extractListing(page("", "Quiet street with highway noise."));
    expect(road.traits.road).toBe("highway");

    const hoa = extractListing(page("", "No HOA fee of $25."));
    expect(hoa.traits.hoa).toBe("none");
    expect(hoa.facts.hoaMonthlyCents).toBeUndefined();
  });

  it("skips a broken JSON-LD script and still lists facts the page did not provide", () => {
    const extracted = extractListing(
      page(`<script type="application/ld+json">{not json}</script>`, "Hardwood floors."),
    );
    expect(extracted.traits.carpet).toBe("none");
    expect(extracted.missing).toEqual(["Address", "Price", "Beds", "Baths", "Living area", "Lot"]);
    expect(extracted.uncertain).toContain("Carpet");
  });
});
