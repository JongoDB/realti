import { describe, expect, it, vi } from "vitest";
import { extractListing } from "../../lib/listings/extract";
import { acceptListingImageUrl } from "../../lib/listings/image-url";
import { readListing } from "../../lib/listings/read-listing";

const hagueUrl = "https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/";
const hinesUrl = "https://www.redfin.com/OH/Columbus/3548-Hines-Rd-43230/home/79705266";
const sunburyUrl =
  "https://www.realtor.com/realestateandhomes-detail/984-Sunbury-Rd_Columbus_OH_43219_M30821-45699";

const zillowPhoto = "https://photos.zillowstatic.com/fp/1a2b3c-cc_ft_960.jpg";
const zillowSecond = "https://photos.zillowstatic.com/fp/4d5e6f-cc_ft_960.jpg";
const redfinPhoto = "https://ssl.cdn-redfin.com/photo/68/bigphoto/266/79705266_0.jpg";
const realtorPhoto = "https://ap.rdcpix.com/abc123l-m1234567890od-w1024_h768.jpg";

function page(head: string, body = "") {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function jsonLd(value: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
}

function residence(street: string, city: string, extra: Record<string, unknown> = {}) {
  return {
    "@type": "SingleFamilyResidence",
    address: { streetAddress: street, addressLocality: city, addressRegion: "OH", postalCode: "43204" },
    floorSize: { value: 1400, unitCode: "FTK" },
    offers: { "@type": "Offer", price: 164900 },
    ...extra,
  };
}

const neighborUrl = "https://www.zillow.com/homedetails/8595-Pleasant-Plain-Rd-Brookville-OH-45309/1_zpid/";

function ogUrl(url: string) {
  return `<meta property="og:url" content="${url}">`;
}

function canonical(url: string) {
  return `<link rel="canonical" href="${url}">`;
}

function nextData(value: unknown) {
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(value)}</script>`;
}

function htmlResponse(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html" } });
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("acceptListingImageUrl", () => {
    it("keeps an https image on exactly that site's image host", () => {
      expect(acceptListingImageUrl(zillowPhoto, "zillow")).toBe(zillowPhoto);
      expect(acceptListingImageUrl(redfinPhoto, "redfin")).toBe(redfinPhoto);
      expect(acceptListingImageUrl(realtorPhoto, "realtor")).toBe(realtorPhoto);
    });

    it("refuses the listing site itself and every other subdomain", () => {
      const refused: [string, "zillow" | "redfin" | "realtor"][] = [
        ["https://zillowstatic.com/a.jpg", "zillow"],
        ["https://maps.zillowstatic.com/a.jpg", "zillow"],
        ["https://a.photos.zillowstatic.com/a.jpg", "zillow"],
        ["https://www.zillow.com/img/a.jpg", "zillow"],
        ["https://zillow.com/img/a.jpg", "zillow"],
        ["https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/", "zillow"],
        ["https://cdn-redfin.com/a.jpg", "redfin"],
        ["https://ssl2.cdn-redfin.com/a.jpg", "redfin"],
        ["https://www.redfin.com/a.jpg", "redfin"],
        ["https://rdcpix.com/a.jpg", "realtor"],
        ["https://ar.rdcpix.com/a.jpg", "realtor"],
        ["https://static.realtor.com/a.jpg", "realtor"],
        ["https://www.realtor.com/a.jpg", "realtor"],
      ];
      for (const [raw, source] of refused) expect(acceptListingImageUrl(raw, source), raw).toBeNull();
    });

    it("returns the normalized URL for an uppercase host and the default port", () => {
      expect(acceptListingImageUrl("  HTTPS://Photos.ZillowStatic.com:443/fp/a.jpg  ", "zillow")).toBe(
        "https://photos.zillowstatic.com/fp/a.jpg",
      );
      expect(acceptListingImageUrl("https://PHOTOS.ZILLOWSTATIC.COM/fp/a.jpg", "zillow")).toBe(
        "https://photos.zillowstatic.com/fp/a.jpg",
      );
      expect(acceptListingImageUrl("https://ssl.cdn-redfin.com:443/photo/a.jpg", "redfin")).toBe(
        "https://ssl.cdn-redfin.com/photo/a.jpg",
      );
    });

    it("refuses the reviewer's lookalike probes", () => {
      const refused = [
        "https://photos.zillowstatic.c\u043em/a.jpg",
        "https://photos.zillowstatic.xn--cm-fmc/a.jpg",
        "https://xn--photos-zillowstatic-com/a.jpg",
        "https://photos.zillowstatic\uff0ecom/a.jpg",
        "https://photos\uff0ezillowstatic.com/a.jpg",
        "https://evil.com\\@photos.zillowstatic.com/a.jpg",
        "https://photos.zillowstatic.com\\@evil.com/a.jpg",
        "https://user@photos.zillowstatic.com/a.jpg",
        "https://photos.zillowstatic.com@evil.com/a.jpg",
        "https://evil.com#@photos.zillowstatic.com/a.jpg",
        "https://evil.com?@photos.zillowstatic.com/a.jpg",
        "https://photos.zillowstatic.com:444/a.jpg",
        "https://photos.zillowstatic.com./a.jpg",
        "https://photos.zillowstatic.com/a b.jpg",
      ];
      for (const raw of refused) expect(acceptListingImageUrl(raw, "zillow"), raw).toBeNull();
    });

    it("refuses a source name that is not a listing site, including object keys", () => {
      for (const source of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
        expect(acceptListingImageUrl(zillowPhoto, source as "zillow")).toBeNull();
      }
    });

    it("refuses another site's CDN for this listing", () => {
      expect(acceptListingImageUrl(redfinPhoto, "zillow")).toBeNull();
      expect(acceptListingImageUrl(zillowPhoto, "redfin")).toBeNull();
      expect(acceptListingImageUrl(zillowPhoto, "realtor")).toBeNull();
      expect(acceptListingImageUrl(realtorPhoto, "zillow")).toBeNull();
    });

    it("always refuses a link that is not a listing site", () => {
      expect(acceptListingImageUrl(zillowPhoto, "other")).toBeNull();
      expect(acceptListingImageUrl("https://example.com/a.jpg", "other")).toBeNull();
    });

    it("refuses data URIs, http, credentials, ports, IP hosts, foreign hosts, and lookalikes", () => {
      const refused = [
        "data:image/png;base64,iVBORw0KGgo=",
        "javascript:alert(1)",
        "http://photos.zillowstatic.com/fp/a.jpg",
        "//photos.zillowstatic.com/fp/a.jpg",
        "/fp/a.jpg",
        "https://user:pass@photos.zillowstatic.com/fp/a.jpg",
        "https://photos.zillowstatic.com:8443/fp/a.jpg",
        "https://photos.zillowstatic.com./fp/a.jpg",
        "https://127.0.0.1/a.jpg",
        "https://169.254.169.254/latest",
        "https://[::1]/a.jpg",
        "https://example.com/a.jpg",
        "https://zillowstatic.com.evil.com/a.jpg",
        "https://photos.zillowstatic.com.evil.com/a.jpg",
        "https://evilzillowstatic.com/a.jpg",
        "https://zillow.com.evil.com/a.jpg",
        "https://evilzillow.com/a.jpg",
        "https://zillowstatic.co/a.jpg",
        "",
        "   ",
      ];
      for (const raw of refused) expect(acceptListingImageUrl(raw, "zillow"), raw).toBeNull();
    });

    it("refuses a value that is not a string or is longer than 2000 characters", () => {
      expect(acceptListingImageUrl(null, "zillow")).toBeNull();
      expect(acceptListingImageUrl(undefined, "zillow")).toBeNull();
      expect(acceptListingImageUrl(42, "zillow")).toBeNull();
      expect(acceptListingImageUrl({ url: zillowPhoto }, "zillow")).toBeNull();
      expect(acceptListingImageUrl([zillowPhoto], "zillow")).toBeNull();
      const base = "https://photos.zillowstatic.com/fp/";
      const fits = `${base}${"a".repeat(2000 - base.length)}`;
      expect(fits).toHaveLength(2000);
      expect(acceptListingImageUrl(fits, "zillow")).toBe(fits);
      expect(acceptListingImageUrl(`${fits}a`, "zillow")).toBeNull();
    });
  });

  describe("capture during the listing read", () => {
    it("takes og:image when og:url names the home", () => {
      const html = page(
        `${ogUrl(hagueUrl)}<meta property="og:image" content="${zillowPhoto}"><meta name="twitter:image" content="${zillowSecond}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      const extracted = extractListing(html, hagueUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.imageUrl).toBe(zillowPhoto);
    });

    it("takes og:image when the canonical link names the home and there is no og:url", () => {
      const absolute = page(
        `${canonical("https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid")}<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      expect(extractListing(absolute, hagueUrl).imageUrl).toBe(zillowPhoto);

      const relative = page(
        `<link href="/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/" rel="canonical"><meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      expect(extractListing(relative, hagueUrl).imageUrl).toBe(zillowPhoto);
    });

    it("takes twitter:image when og:image is missing or refused", () => {
      const html = page(
        `${ogUrl(hagueUrl)}<meta property="og:image" content="https://cdn.example.com/a.jpg"><meta name="twitter:image" content="${zillowSecond}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      expect(extractListing(html, hagueUrl).imageUrl).toBe(zillowSecond);
    });

    it("takes no page-level image when the page does not name the home", () => {
      const unnamed = page(
        `<meta property="og:image" content="${zillowPhoto}"><meta name="twitter:image" content="${zillowSecond}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      const extracted = extractListing(unnamed, hagueUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.imageUrl).toBeNull();

      const otherSite = page(
        `${ogUrl("https://www.redfin.com/OH/Columbus/227-S-Hague-Ave-43204/home/1")}<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      expect(extractListing(otherSite, hagueUrl).imageUrl).toBeNull();
    });

    it("reads og:url before the canonical link", () => {
      const html = page(
        `${ogUrl(neighborUrl)}${canonical(hagueUrl)}<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      expect(extractListing(html, hagueUrl).imageUrl).toBeNull();
    });

    it("prefers the matching JSON-LD residence's image array over og:image", () => {
      const html = page(
        `<meta property="og:image" content="${zillowSecond}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus", { image: ["data:image/png;base64,AAAA", zillowPhoto] })),
      );
      expect(extractListing(html, hagueUrl).imageUrl).toBe(zillowPhoto);
    });

    it("reads a JSON-LD ImageObject and an array of them", () => {
      const single = page(
        "",
        jsonLd({
          "@type": ["Product", "RealEstateListing"],
          offers: { "@type": "Offer", price: 354900 },
          mainEntity: residence("3548 Hines Rd", "Columbus", { image: { "@type": "ImageObject", url: redfinPhoto } }),
        }),
      );
      expect(extractListing(single, hinesUrl).imageUrl).toBe(redfinPhoto);

      const list = page(
        "",
        jsonLd(
          residence("984 Sunbury Rd", "Columbus", {
            image: [
              { "@type": "ImageObject", url: "https://evilrdcpix.com/a.jpg" },
              { "@type": "ImageObject", url: realtorPhoto },
            ],
          }),
        ),
      );
      expect(extractListing(list, sunburyUrl).imageUrl).toBe(realtorPhoto);
    });

    it("does not take a neighbor's JSON-LD image, or og:image unless the page names the home", () => {
      const list = jsonLd({
        "@type": "ItemList",
        itemListElement: [
          residence("8595 Pleasant Plain Rd", "Brookville", { image: zillowPhoto }),
          residence("227 South Hague Avenue", "Columbus"),
        ],
      });
      const unnamed = page(`<meta property="og:image" content="${zillowSecond}">`, list);
      expect(extractListing(unnamed, hagueUrl).imageUrl).toBeNull();

      const named = page(`${ogUrl(hagueUrl)}<meta property="og:image" content="${zillowSecond}">`, list);
      expect(extractListing(named, hagueUrl).imageUrl).toBe(zillowSecond);
    });

    it("takes no image when the home is only a similar home on another home's page", () => {
      const html = page(
        `${ogUrl(neighborUrl)}<meta property="og:image" content="${zillowSecond}">`,
        jsonLd(
          residence("8595 Pleasant Plain Rd", "Brookville", {
            image: zillowPhoto,
            isSimilarTo: [residence("227 South Hague Avenue", "Columbus")],
          }),
        ),
      );
      const extracted = extractListing(html, hagueUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.imageUrl).toBeNull();
    });

    it("takes no image when the home is only an embedded nearby home", () => {
      const html = page(
        `${ogUrl(neighborUrl)}<meta property="og:image" content="${zillowSecond}">`,
        nextData({
          props: {
            pageProps: {
              property: {
                price: 700000,
                address: { streetAddress: "8595 Pleasant Plain Rd", city: "Brookville", state: "OH", zipcode: "45309" },
                nearbyHomes: [
                  {
                    price: 164900,
                    livingArea: 1400,
                    address: { streetAddress: "227 S Hague Ave", city: "Columbus", state: "OH", zipcode: "43204" },
                  },
                ],
              },
            },
          },
        }),
      );
      const extracted = extractListing(html, hagueUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.facts.addressLine).toBe("227 S Hague Ave");
      expect(extracted.imageUrl).toBeNull();
    });

    it("takes no image when the page is a different home", () => {
      const html = page(
        `<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("8595 Pleasant Plain Rd", "Brookville", { image: zillowPhoto })),
      );
      const extracted = extractListing(html, hagueUrl);
      expect(extracted.matched).toBe(false);
      expect(extracted.imageUrl).toBeNull();
    });

    it("takes no image from a foreign host", () => {
      const html = page(
        `${ogUrl(hagueUrl)}<meta property="og:image" content="https://images.evil.com/house.jpg"><meta name="twitter:image" content="http://photos.zillowstatic.com/a.jpg">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus", { image: "https://zillowstatic.com.evil.com/a.jpg" })),
      );
      const extracted = extractListing(html, hagueUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.imageUrl).toBeNull();
    });

    it("returns the image in the read result and nothing for a mismatched, blocked, or other read", async () => {
      const matched = page(
        `${ogUrl(hagueUrl)}<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("227 South Hague Avenue", "Columbus")),
      );
      const read = await readListing(hagueUrl, async () => htmlResponse(matched));
      expect(read).toMatchObject({ ok: true, fetched: true, matched: true, imageUrl: zillowPhoto });

      const mismatched = page(
        `<meta property="og:image" content="${zillowPhoto}">`,
        jsonLd(residence("8595 Pleasant Plain Rd", "Brookville")),
      );
      const missed = await readListing(hagueUrl, async () => htmlResponse(mismatched));
      expect(missed).toEqual({ ok: true, fetched: false, message: "The listing site did not return the page." });

      const blocked = await readListing(hagueUrl, async () =>
        htmlResponse(`Access denied <meta property="og:image" content="${zillowPhoto}">`),
      );
      expect(blocked).toMatchObject({
        ok: true,
        fetched: true,
        notice: "The listing site did not return the page. The address is from the link.",
        imageUrl: null,
      });

      const other = vi.fn();
      expect(await readListing("https://example.com/house.jpg", other)).toEqual({
        ok: true,
        fetched: false,
        message: "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com.",
      });
      expect(other).not.toHaveBeenCalled();
    });
  });
});
