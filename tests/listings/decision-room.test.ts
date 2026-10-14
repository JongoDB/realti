import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FactRows } from "../../app/s/[searchId]/homes/fact-fields";
import { emptyFacts } from "../../app/s/[searchId]/homes/fact-values";
import { addressFromListingUrl, postalFromListingUrl } from "../../lib/listings/address-match";
import { extractListing } from "../../lib/listings/extract";
import { readListing } from "../../lib/listings/read-listing";

function page(body: string) {
  return `<!doctype html><html><head></head><body>${body}</body></html>`;
}

function jsonLd(value: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
}

const hagueUrl = "https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/";
const hinesUrl = "https://www.redfin.com/OH/Columbus/3548-Hines-Rd-43230/home/79705266";
const sunburyUrl =
  "https://www.realtor.com/realestateandhomes-detail/984-Sunbury-Rd_Columbus_OH_43219_M30821-45699";

function home(street: string, city: string, sqft: number, description: string) {
  return {
    "@type": "SingleFamilyResidence",
    address: { streetAddress: street, addressLocality: city, addressRegion: "OH", postalCode: "43204" },
    floorSize: { value: sqft, unitCode: "FTK" },
    numberOfBedrooms: 4,
    numberOfBathroomsTotal: 2,
    offers: { "@type": "Offer", price: 354900 },
    description,
  };
}

describe("docs/specs/decision-room.md", () => {
  it("parses street and city from Zillow, Redfin, and Realtor.com paths", () => {
    expect(addressFromListingUrl(hagueUrl)).toEqual({ number: "227", street: "s hague", city: "columbus" });
    expect(addressFromListingUrl(hinesUrl)).toEqual({ number: "3548", street: "hines", city: "columbus" });
    expect(addressFromListingUrl(sunburyUrl)).toEqual({ number: "984", street: "sunbury", city: "columbus" });
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/33848330_zpid/")).toBeNull();
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/123-Main-St/123_zpid/")).toBeNull();
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/15-Oak-Parkway-Columbus-OH-43204/1_zpid/")).toEqual({
      number: "15",
      street: "oak",
      city: "columbus",
    });
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/10-Point-Dr-Columbus-OH-43204/1_zpid/")).toEqual({
      number: "10",
      street: "point",
      city: "columbus",
    });
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/12-Deer-Run-Columbus-OH-43204/1_zpid/")).toEqual({
      number: "12",
      street: "deer",
      city: "columbus",
    });
    expect(addressFromListingUrl("https://www.zillow.com/homedetails/12-Deer-Run-Dr-Columbus-OH-43204/1_zpid/")).toEqual({
      number: "12",
      street: "deer run",
      city: "columbus",
    });
    expect(
      addressFromListingUrl("https://www.zillow.com/homes/220-Ketner-Farm-Rd-China-Grove-NC-28023_rb/"),
    ).toEqual({ number: "220", street: "ketner farm", city: "china grove" });
    expect(
      postalFromListingUrl(
        "https://www.zillow.com/homedetails/220-Ketner-Farm-Rd-China-Grove-NC-28023/459183079_zpid/",
      ),
    ).toEqual({ addressLine: "220 Ketner Farm Rd", city: "China Grove", state: "NC", zip: "28023" });
    expect(postalFromListingUrl(hinesUrl)).toEqual({
      addressLine: "3548 Hines Rd",
      city: "Columbus",
      state: "OH",
      zip: "43230",
    });
    expect(postalFromListingUrl(sunburyUrl)).toEqual({
      addressLine: "984 Sunbury Rd",
      city: "Columbus",
      state: "OH",
      zip: "43219",
    });
    expect(
      postalFromListingUrl(
        "https://www.realtor.com/rentals/details/984-Sunbury-Rd_Columbus_OH_43219_M30821-45699",
      ),
    ).toEqual({ addressLine: "984 Sunbury Rd", city: "Columbus", state: "OH", zip: "43219" });
  });

  it("fills only the record whose street and city match the URL", () => {
    const html = page(
      jsonLd(home("8595 Pleasant Plain Rd", "Brookville", 3302, "Finished basement. 2-car garage. Fenced yard.")) +
        jsonLd(home("3548 Hines Road", "Columbus", 1782, "Quiet dead-end road.")),
    );
    const extracted = extractListing(html, hinesUrl);
    expect(extracted.matched).toBe(true);
    expect(extracted.facts.addressLine).toBe("3548 Hines Road");
    expect(extracted.facts.city).toBe("Columbus");
    expect(extracted.facts.sqft).toBe(1782);
    expect(extracted.facts.priceCents).toBe(35_490_000);
    expect(extracted.traits.fenced).toBeUndefined();
    expect(extracted.traits.road).toBe("quiet");
    expect(extracted.uncertain).toContain("Road");
  });

  it("still marks a description fact Check when it comes from the matching record", () => {
    const html = page(
      jsonLd({
        "@type": "SingleFamilyResidence",
        address: {
          streetAddress: "227 South Hague Avenue",
          addressLocality: "Columbus",
          addressRegion: "OH",
          postalCode: "43204",
        },
        offers: { price: 164900 },
        description: "3 bed 1 bath on a quiet street.",
      }),
    );
    const extracted = extractListing(html, hagueUrl);
    expect(extracted.facts.addressLine).toBe("227 South Hague Avenue");
    expect(extracted.facts.beds).toBe(3);
    expect(extracted.uncertain).toContain("Beds");
    expect(extracted.facts.priceCents).toBe(16_490_000);
    expect(extracted.uncertain).not.toContain("Price");
  });

  it("leaves every field empty when the page address does not match, or the path has no street", async () => {
    const html = page(jsonLd(home("8595 Pleasant Plain Rd", "Brookville", 3302, "4 beds.")));
    const missed = await readListing(hinesUrl, async () => new Response(html, { status: 200 }));
    expect(missed).toEqual({
      ok: true,
      fetched: false,
      message: "The listing site did not return the page.",
    });

    const noStreet = await readListing("https://www.zillow.com/homedetails/33848330_zpid/", async () => {
      return new Response(html, { status: 200 });
    });
    expect(noStreet).toEqual({
      ok: true,
      fetched: false,
      message: "The listing site did not return the page.",
    });
  });

  it("reads a zpid share link from the address URL the site redirects to", async () => {
    const share = "https://www.zillow.com/homedetails/2064094539_zpid/?utm_source=txtshare";
    const landed = "https://www.zillow.com/homedetails/4199-Old-Marlboro-Rd-Sophia-NC-27350/2064094539_zpid/";
    const html = page(
      jsonLd({
        "@type": "SingleFamilyResidence",
        address: {
          streetAddress: "4199 Old Marlboro Rd",
          addressLocality: "Sophia",
          addressRegion: "NC",
          postalCode: "27350",
        },
        floorSize: { value: 1450, unitCode: "FTK" },
        offers: { "@type": "Offer", price: 189000 },
      }),
    );
    const read = await readListing(share, async (input) => {
      const href = input instanceof URL ? input.href : String(input);
      if (!href.includes("Old-Marlboro")) {
        return new Response(null, { status: 301, headers: { location: landed } });
      }
      return new Response(html, { status: 200 });
    });
    expect(read).toMatchObject({
      ok: true,
      fetched: true,
      matched: true,
      facts: {
        addressLine: "4199 Old Marlboro Rd",
        city: "Sophia",
        state: "NC",
        zip: "27350",
        priceCents: 18_900_000,
        sqft: 1450,
      },
    });
    if (read.ok && read.fetched) expect(read.notice).toBeUndefined();
  });

  it("fills the address from the redirect when that page is refused", async () => {
    const share = "https://www.zillow.com/homedetails/2064094539_zpid/";
    const landed = "https://www.zillow.com/homedetails/4199-Old-Marlboro-Rd-Sophia-NC-27350/2064094539_zpid/";
    const read = await readListing(share, async (input) => {
      const href = input instanceof URL ? input.href : String(input);
      if (!href.includes("Old-Marlboro")) {
        return new Response(null, { status: 301, headers: { location: landed } });
      }
      return new Response("nope", { status: 403 });
    });
    expect(read).toEqual({
      ok: true,
      fetched: true,
      notice: "The listing site did not return the page. The address is from the link.",
      facts: { addressLine: "4199 Old Marlboro Rd", city: "Sophia", state: "NC", zip: "27350" },
      traits: {},
      uncertain: [],
      missing: ["Price", "Beds", "Baths", "Living area", "Lot"],
      matched: true,
      imageUrl: null,
      photoUrls: [],
    });
  });

  it("keeps the pasted address when the site redirects to a different home", async () => {
    const landed = "https://www.zillow.com/homedetails/8595-Pleasant-Plain-Rd-Brookville-OH-45309/1_zpid/";
    const html = page(jsonLd(home("8595 Pleasant Plain Rd", "Brookville", 3302, "")));
    const read = await readListing(hagueUrl, async (input) => {
      const href = input instanceof URL ? input.href : String(input);
      if (href.startsWith(hagueUrl)) {
        return new Response(null, { status: 301, headers: { location: landed } });
      }
      return new Response(html, { status: 200 });
    });
    expect(read).toEqual({
      ok: true,
      fetched: false,
      message: "The listing site did not return the page.",
    });
  });

  it("matches a unit on the page and ignores suffix and case", () => {
    const html = page(
      jsonLd(
        home("984 Sunbury Road Apt 2", "Columbus", 1170, ""),
      ),
    );
    const extracted = extractListing(html, sunburyUrl);
    expect(extracted.matched).toBe(true);
    expect(extracted.facts.sqft).toBe(1170);
    expect(extracted.facts.addressLine).toBe("984 Sunbury Road Apt 2");
  });

  const ketnerUrl = "https://www.zillow.com/homedetails/220-Ketner-Farm-Rd-China-Grove-NC-28023/459183079_zpid/";

  it("reads the enclosing listing price and the same-home record, not a neighbor or a Zestimate", () => {
    const listing = {
      "@type": ["RealEstateListing", "Product"],
      offers: {
        "@type": "Offer",
        price: 385000,
        itemOffered: {
          "@type": "SingleFamilyResidence",
          address: {
            streetAddress: "220 Ketner Farm Rd",
            addressLocality: "China Grove",
            addressRegion: "NC",
            postalCode: "28023",
          },
          floorSize: { value: 1589, unitCode: "FTK" },
        },
      },
    };
    const cache = {
      q: {
        property: {
          zpid: 459183079,
          price: 385000,
          zestimate: 418500,
          bedrooms: null,
          bathrooms: 2,
          livingArea: 1589,
          lotSize: 40510,
          yearBuilt: 2023,
          homeStatus: "SOLD",
          homeType: "SINGLE_FAMILY",
          monthlyHoaFee: null,
          daysOnZillow: 1041,
          address: { streetAddress: "220 Ketner Farm Rd", city: "China Grove", state: "NC", zipcode: "28023" },
          resoFacts: { taxAnnualAmount: 1881, lotSize: "0.93 Acres", hasGarage: false },
          description: "220 Ketner Farm Rd, China Grove, NC 28023 is a single family home that contains 1,589 sq ft.",
        },
      },
      nearby: {
        property: {
          zpid: 1,
          price: 999000,
          bedrooms: 9,
          bathrooms: 9,
          address: { streetAddress: "280 Ketner Farm Rd", city: "China Grove", state: "NC", zipcode: "28023" },
        },
      },
    };
    const html = page(
      jsonLd({
        "@type": "ItemList",
        itemListElement: [
          home("8595 Pleasant Plain Rd", "Brookville", 3302, "4 beds."),
          listing,
        ],
      }) +
        `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: { pageProps: { componentProps: { gdpClientCache: JSON.stringify(cache) } } },
        })}</script>`,
    );
    const extracted = extractListing(html, ketnerUrl);
    expect(extracted.matched).toBe(true);
    expect(extracted.facts).toMatchObject({
      addressLine: "220 Ketner Farm Rd",
      city: "China Grove",
      state: "NC",
      zip: "28023",
      priceCents: 38_500_000,
      baths: 2,
      sqft: 1589,
      lotSqft: 40510,
      yearBuilt: 2023,
      propertyType: "single_family",
      status: "sold",
      taxAnnualCents: 188_100,
      garage: false,
    });
    expect(extracted.facts.beds).toBeUndefined();
    expect(extracted.facts.daysOnMarket).toBeUndefined();
    expect(extracted.missing).toEqual(["Beds"]);
  });

  it("does not use a Zestimate when the same-home record has no price", () => {
    const cache = {
      property: {
        price: null,
        zestimate: 418500,
        address: { streetAddress: "220 Ketner Farm Rd", city: "China Grove" },
      },
    };
    const html = page(
      `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: { pageProps: { componentProps: { gdpClientCache: JSON.stringify(cache) } } },
      })}</script>`,
    );
    const extracted = extractListing(html, ketnerUrl);
    expect(extracted.facts.priceCents).toBeUndefined();
    expect(extracted.facts.addressLine).toBe("220 Ketner Farm Rd");
  });

  it("reads a Redfin offer and the address section for that home only", () => {
    const payload = {
      payload: {
        addressSectionInfo: {
          priceInfo: { amount: 354900 },
          sqFt: { value: 1782 },
          beds: 4,
          baths: 2,
          yearBuilt: 1979,
          lotSize: 7405,
          city: "Columbus",
          state: "OH",
          zip: "43230",
          streetAddress: { assembledAddress: "3548 Hines Rd" },
          status: { displayValue: "Active", longerDefinitionToken: "active" },
          cumulativeDaysOnMarket: 38,
          propertyType: 6,
        },
        other: {
          addressSectionInfo: {
            priceInfo: { amount: 700000 },
            lotSize: 99999,
            city: "Brookville",
            streetAddress: { assembledAddress: "8595 Pleasant Plain Rd" },
          },
        },
      },
    };
    const initial = {
      "ReactServerAgent.cache": {
        dataCache: { "/stingray/api/home/details/aboveTheFold": { res: { text: `{}&&${JSON.stringify(payload)}` } } },
      },
    };
    const html = page(
      jsonLd({
        "@type": ["Product", "RealEstateListing"],
        offers: { "@type": "Offer", price: 354900 },
        mainEntity: home("3548 Hines Rd", "Columbus", 1782, "Quiet dead-end road."),
      }) +
        jsonLd([
          home("8595 Pleasant Plain Rd", "Brookville", 3302, "Finished basement."),
          { "@type": "Product", offers: { "@type": "Offer", price: 700000 } },
        ]) +
        `<script>root.__reactServerState.InitialContext = ${JSON.stringify(initial)};</script>`,
    );
    const extracted = extractListing(html, hinesUrl);
    expect(extracted.facts).toMatchObject({
      addressLine: "3548 Hines Rd",
      city: "Columbus",
      priceCents: 35_490_000,
      beds: 4,
      baths: 2,
      sqft: 1782,
      lotSqft: 7405,
      yearBuilt: 1979,
      status: "active",
      daysOnMarket: 38,
    });
    expect(extracted.facts.priceCents).not.toBe(70_000_000);
  });

  it("reads a Realtor.com property record whose street and city match", () => {
    const html = page(
      `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            initialReduxState: {
              propertyDetails: {
                list_price: 249997,
                status: "for_sale",
                description: { beds: 3, baths: 1, sqft: 1170, lot_sqft: 8712, year_built: 1955, type: "single_family" },
                location: { address: { line: "984 Sunbury Rd", city: "Columbus", state_code: "OH", postal_code: "43219" } },
              },
              nearby: {
                list_price: 100,
                location: { address: { line: "1 Other St", city: "Columbus" } },
              },
            },
          },
        },
      })}</script>`,
    );
    const extracted = extractListing(html, sunburyUrl);
    expect(extracted.facts).toMatchObject({
      addressLine: "984 Sunbury Rd",
      city: "Columbus",
      state: "OH",
      zip: "43219",
      priceCents: 24_999_700,
      beds: 3,
      baths: 1,
      sqft: 1170,
      lotSqft: 8712,
      yearBuilt: 1955,
      propertyType: "single_family",
      status: "active",
    });
  });

  it("fills the address from the link when the listing site does not return the page", async () => {
    const read = await readListing(ketnerUrl, async () => new Response("nope", { status: 403 }));
    expect(read).toMatchObject({
      ok: true,
      fetched: true,
      notice: "The listing site did not return the page. The address is from the link.",
      facts: { addressLine: "220 Ketner Farm Rd", city: "China Grove", state: "NC", zip: "28023" },
      missing: ["Price", "Beds", "Baths", "Living area", "Lot"],
    });
    if (read.ok && read.fetched) expect(read.facts.priceCents).toBeUndefined();
  });

  // docs/specs/ui-overhaul.md § Add home replaces the open form with fact rows; the trait rules
  // still sit in a closed More facts.
  it("keeps the confirm facts in view and trait rules inside a closed More facts", () => {
    const html = renderToStaticMarkup(
      createElement(FactRows, {
        values: { ...emptyFacts, status: "active", propertyType: "single_family", sqft: "1860" },
        onChange: () => {},
      }),
    );
    const row = (key: string) => html.indexOf(`data-fact-row="${key}"`);
    expect(row("price")).toBeGreaterThan(-1);
    expect(row("price")).toBeLessThan(row("beds"));
    expect(row("beds")).toBeLessThan(row("baths"));
    expect(row("baths")).toBeLessThan(row("sqft"));
    expect(row("sqft")).toBeLessThan(row("propertyType"));
    expect(row("propertyType")).toBeLessThan(row("status"));
    expect(row("status")).toBeLessThan(row("stories"));
    expect(row("stories")).toBeLessThan(row("address"));
    expect(row("address")).toBeLessThan(row("more"));
    expect(html).toMatch(/data-fact-row="more" aria-expanded="false"/);
    // Trait rules post with the form but show only once More facts is open.
    expect(html).toContain('name="hvac"');
    expect(row("hvac")).toBe(-1);
    expect(html).not.toContain("Heat and cool");
    expect(html).toContain("Living area");
    expect(html).toContain("1,860 sqft");
    expect(html).toContain("For sale");
    expect(html).toContain("Single family");
  });
});
