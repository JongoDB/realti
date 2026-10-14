import { describe, expect, it } from "vitest";
import { extractListing } from "../../lib/listings/extract";
import { acceptListingPhotoUrls, maxListingPhotos } from "../../lib/listings/image-url";
import { readListing } from "../../lib/listings/read-listing";

// Synthetic listing pages with the shapes each site served on 2026-10-14 (docs/specs/listing-gallery.md
// § Capture). The addresses, ids, and photo hashes are made up; no real page is copied here.

const dogwoodUrl = "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd-Mooresville-NC-28115/54112233_zpid/";
const saddleUrl = "https://www.redfin.com/NC/Salisbury/42-Saddle-Creek-Ln-28146/home/98765432";
const millUrl = "https://www.realtor.com/realestateandhomes-detail/907-Old-Mill-Ct_Concord_NC_28025_M61234-56789";

function page(head: string, body = "") {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function jsonLd(value: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
}

function nextData(value: unknown) {
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(value)}</script>`;
}

function meta(url: string, image?: string) {
  return `<meta property="og:url" content="${url}">${image ? `<meta property="og:image" content="${image}">` : ""}`;
}

function residence(street: string, city: string, extra: Record<string, unknown> = {}) {
  return {
    "@type": "SingleFamilyResidence",
    address: { streetAddress: street, addressLocality: city, addressRegion: "NC", postalCode: "28115" },
    floorSize: { value: 2000, unitCode: "FTK" },
    offers: { "@type": "Offer", price: 450000 },
    ...extra,
  };
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

// Zillow: __NEXT_DATA__ → props.pageProps.componentProps.gdpClientCache, a JSON string keyed by query.

const zillowWidths = [192, 384, 576, 768, 960, 1152, 1344, 1536];
const zillowHash = (n: number) => `c0ffee${"0".repeat(18)}${n.toString(16).padStart(8, "0")}`;
const zillowPhoto = (n: number, width = 1536) => `https://photos.zillowstatic.com/fp/${zillowHash(n)}-cc_ft_${width}.jpg`;
const zillowFull = (n: number) => `https://photos.zillowstatic.com/fp/${zillowHash(n)}-p_d.jpg`;

function responsivePhoto(n: number, widths = zillowWidths) {
  return {
    caption: "",
    subjectType: null,
    url: zillowFull(n),
    mixedSources: {
      jpeg: widths.map((width) => ({ url: zillowPhoto(n, width), width })),
      webp: widths.map((width) => ({ url: zillowPhoto(n, width).replace(/\.jpg$/, ".webp"), width })),
    },
  };
}

function zillowProperty(zpid: number, street: string, city: string, photos: unknown[]) {
  return { zpid, streetAddress: street, city, state: "NC", zipcode: "28115", photoCount: photos.length, responsivePhotos: photos };
}

const dogwoodKey = 'ForSalePriorityQuery{"zpid":54112233,"altId":null,"deviceTypeV2":"WEB_DESKTOP"}';

function zillowPage(cache: unknown, options: { encode?: boolean; image?: string } = {}) {
  const gdpClientCache = options.encode === false ? cache : JSON.stringify(cache);
  return page(
    meta(dogwoodUrl, options.image ?? zillowPhoto(0)),
    jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville")) +
      nextData({ props: { pageProps: { componentProps: { gdpClientCache } } } }),
  );
}

function dogwoodCache(photos: unknown[]) {
  return { [dogwoodKey]: { property: zillowProperty(54112233, "118 Dogwood Hollow Rd", "Mooresville", photos) } };
}

// Redfin: the matched RealEstateListing's bigphoto, and every same-directory, same-MLS URL in the HTML.

const redfinPhoto = (n: number, variant?: number, mls = "4041146", dir = "146") =>
  `https://ssl.cdn-redfin.com/photo/150/bigphoto/${dir}/${mls}_${n}${variant == null ? "" : `_${variant}`}.jpg`;
const escaped = (url: string) => url.replaceAll("/", "\\/");

function redfinListing(image: unknown) {
  return {
    "@context": "https://schema.org",
    "@type": ["Product", "RealEstateListing"],
    name: "42 Saddle Creek Ln, Salisbury, NC 28146",
    image,
    offers: { "@type": "Offer", price: 489000 },
    mainEntity: {
      "@type": "SingleFamilyResidence",
      address: { streetAddress: "42 Saddle Creek Ln", addressLocality: "Salisbury", addressRegion: "NC", postalCode: "28146" },
      floorSize: { value: 2240, unitCode: "FTK" },
    },
  };
}

function redfinPage(cover: string | null, body: string, ogImage?: string) {
  return page(
    meta(saddleUrl, ogImage),
    jsonLd(redfinListing(cover ? { "@type": "ImageObject", url: cover, width: 1024, height: 576 } : undefined)) + body,
  );
}

// Realtor.com: __NEXT_DATA__ → props.pageProps.initialReduxState.propertyDetails.

const realtorHash = (n: number) => `5eed${"0".repeat(24)}${n.toString(16).padStart(4, "0")}`;
const realtorPhoto = (n: number, size = "s") => `https://ap.rdcpix.com/${realtorHash(n)}l-m${3700000000 + n}${size}.jpg`;
const realtorLarge = (n: number) => realtorPhoto(n, "rd-w1280_h960");

function propertyDetails(extra: Record<string, unknown>, hrefs: unknown[]) {
  return {
    property_id: "6123456789",
    location: { address: { line: "907 Old Mill Ct", city: "Concord", state_code: "NC", postal_code: "28025" } },
    list_price: 455000,
    photos: hrefs.map((href, index) => ({ title: null, description: null, href, type: "realtordotcom_mls_listing_image", tags: [index] })),
    augmented_gallery: [{ category: "Kitchen", photos: [{ href: realtorPhoto(900) }] }],
    ...extra,
  };
}

// The JSON-LD residence makes the read a match whatever propertyDetails says.
function realtorPage(details: unknown, ogImage = realtorPhoto(0, "od-w640_h480")) {
  return page(
    meta(millUrl, ogImage),
    jsonLd(residence("907 Old Mill Ct", "Concord")) +
      nextData({ props: { pageProps: { initialReduxState: { propertyDetails: details } } } }),
  );
}

function htmlResponse(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html" } });
}

describe("docs/specs/listing-gallery.md", () => {
  describe("Zillow gallery", () => {
    it("takes the matched property's responsivePhotos in order, at the 1536 jpeg", () => {
      const extracted = extractListing(zillowPage(dogwoodCache(range(0, 4).map((n) => responsivePhoto(n)))), dogwoodUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.photoUrls).toEqual(range(0, 4).map((n) => zillowPhoto(n)));
      expect(extracted.imageUrl).toBe(extracted.photoUrls[0]);
    });

    it("leaves out another home's photos on the same page", () => {
      const cache = {
        'ForSalePriorityQuery{"zpid":99887766}': {
          property: zillowProperty(99887766, "5 Other Rd", "Mooresville", [responsivePhoto(50), responsivePhoto(51)]),
        },
        // Right zpid, wrong street: not this home's record either.
        'VoyagerQuery{"zpid":54112233}': {
          property: zillowProperty(54112233, "9 Elsewhere Ln", "Mooresville", [responsivePhoto(60)]),
        },
        // This home's street on another zpid.
        'NearbyQuery{"zpid":11112222}': {
          property: zillowProperty(11112222, "118 Dogwood Hollow Rd", "Mooresville", [responsivePhoto(70)]),
        },
        ...dogwoodCache([responsivePhoto(1), responsivePhoto(2)]),
      };
      expect(extractListing(zillowPage(cache), dogwoodUrl).photoUrls).toEqual([zillowPhoto(1), zillowPhoto(2)]);
    });

    it("skips a matching record without responsivePhotos for the one that has them", () => {
      const cache = {
        'ForSaleShellQuery{"zpid":54112233}': { property: { zpid: 54112233, streetAddress: "118 Dogwood Hollow Rd", city: "Mooresville" } },
        ...dogwoodCache([responsivePhoto(1)]),
      };
      expect(extractListing(zillowPage(cache), dogwoodUrl).photoUrls).toEqual([zillowPhoto(1)]);
    });

    it("keeps one photo per /fp/ hash", () => {
      const repeat = { ...responsivePhoto(2), url: zillowFull(2) };
      const extracted = extractListing(
        zillowPage(dogwoodCache([responsivePhoto(1), responsivePhoto(2), repeat, responsivePhoto(1, [960])])),
        dogwoodUrl,
      );
      expect(extracted.photoUrls).toEqual([zillowPhoto(1), zillowPhoto(2)]);
    });

    it("takes the widest jpeg at most 1536, or the photo's url when none fits", () => {
      const wide = responsivePhoto(1, [2048, 768, 1536, 1152]);
      const small = responsivePhoto(2, [192, 384]);
      const huge = responsivePhoto(3, [2048, 3072]);
      const none = { url: zillowFull(4), mixedSources: { webp: [{ url: zillowPhoto(4).replace(/\.jpg$/, ".webp"), width: 960 }] } };
      const extracted = extractListing(zillowPage(dogwoodCache([wide, small, huge, none])), dogwoodUrl);
      expect(extracted.photoUrls).toEqual([zillowPhoto(1, 1536), zillowPhoto(2, 384), zillowFull(3), zillowFull(4)]);
    });

    it("keeps at most 100 photos", () => {
      const extracted = extractListing(zillowPage(dogwoodCache(range(0, 129).map((n) => responsivePhoto(n)))), dogwoodUrl);
      expect(extracted.photoUrls).toHaveLength(maxListingPhotos);
      expect(extracted.photoUrls).toEqual(range(0, 99).map((n) => zillowPhoto(n)));
    });

    it("drops a photo off photos.zillowstatic.com and keeps the rest", () => {
      const foreign = {
        url: "https://images.example.com/fp/a-p_d.jpg",
        mixedSources: { jpeg: [{ url: "https://images.example.com/fp/a-cc_ft_960.jpg", width: 960 }] },
      };
      const http = { url: "x", mixedSources: { jpeg: [{ url: zillowPhoto(3).replace("https:", "http:"), width: 960 }] } };
      const extracted = extractListing(zillowPage(dogwoodCache([foreign, responsivePhoto(1), http, responsivePhoto(2)])), dogwoodUrl);
      expect(extracted.photoUrls).toEqual([zillowPhoto(1), zillowPhoto(2)]);
      expect(extracted.imageUrl).toBe(zillowPhoto(1));
    });

    it("falls back to the single image for invalid JSON, a missing path, or no matching record", () => {
      const og = zillowPhoto(40);
      const fallbacks = [
        page(meta(dogwoodUrl, og), jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville")) +
          nextData({ props: { pageProps: { componentProps: { gdpClientCache: "{not json" } } } })),
        page(meta(dogwoodUrl, og), jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville")) +
          nextData({ props: { pageProps: { componentProps: {} } } })),
        page(meta(dogwoodUrl, og), jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville")) +
          '<script id="__NEXT_DATA__" type="application/json">{"props":</script>'),
        page(meta(dogwoodUrl, og), jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville"))),
        zillowPage({ 'ForSalePriorityQuery{"zpid":1}': { property: zillowProperty(1, "5 Other Rd", "Mooresville", [responsivePhoto(1)]) } }, { image: og }),
        zillowPage(dogwoodCache([]), { image: og }),
      ];
      for (const html of fallbacks) {
        const extracted = extractListing(html, dogwoodUrl);
        expect(extracted.matched).toBe(true);
        expect(extracted.imageUrl).toBe(og);
        expect(extracted.photoUrls).toEqual([og]);
      }
    });

    it("reads a cache that is already an object", () => {
      const extracted = extractListing(zillowPage(dogwoodCache([responsivePhoto(1)]), { encode: false }), dogwoodUrl);
      expect(extracted.photoUrls).toEqual([zillowPhoto(1)]);
    });

    it("never fails the read on odd shapes inside the record", () => {
      const odd = dogwoodCache([
        null,
        7,
        "https://photos.zillowstatic.com/fp/x.jpg",
        [responsivePhoto(9)],
        { mixedSources: "nope" },
        { mixedSources: { jpeg: [null, { url: 5, width: "wide" }, { width: 960 }] } },
        responsivePhoto(1),
      ]);
      const extracted = extractListing(zillowPage(odd), dogwoodUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.photoUrls).toEqual([zillowPhoto(1)]);

      const notAList = extractListing(
        zillowPage({ [dogwoodKey]: { property: { ...zillowProperty(54112233, "118 Dogwood Hollow Rd", "Mooresville", []), responsivePhotos: { 0: responsivePhoto(1) } } } }),
        dogwoodUrl,
      );
      expect(notAList.photoUrls).toEqual([zillowPhoto(0)]);
    });
  });

  describe("Redfin gallery", () => {
    const body = [
      // JSON-escaped forms in an inline script, out of order, with a second form of photo 3 and other sizes.
      `<script>window.__state = {"photos":["${escaped(redfinPhoto(3, 0))}","${escaped(redfinPhoto(10, 0))}","${escaped(
        redfinPhoto(2, 0),
      )}","${escaped("https://ssl.cdn-redfin.com/photo/150/mbphoto/146/4041146_2_0.jpg")}"]};</script>`,
      `<img src="${redfinPhoto(3)}">`,
      `<img src="https://ssl.cdn-redfin.com/photo/150/mbpaddedwide/146/genMid.4041146_1.jpg">`,
      // A similar home in the same directory, and one in another directory.
      `<img src="${redfinPhoto(1, 0, "5551146")}"><img src="${redfinPhoto(4, 0, "4041777", "777")}">`,
      `<img src="${redfinPhoto(4, 0, "4041146", "777")}">`,
    ].join("");

    it("takes every bigphoto with the cover's directory and MLS prefix, one per photo number, in number order", () => {
      const extracted = extractListing(redfinPage(redfinPhoto(1), body), saddleUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.photoUrls).toEqual([redfinPhoto(1), redfinPhoto(2, 0), redfinPhoto(3, 0), redfinPhoto(10, 0)]);
      expect(extracted.imageUrl).toBe(extracted.photoUrls[0]);
    });

    it("keeps the first form of each photo number", () => {
      const repeats = `<img src="${redfinPhoto(2)}"><img src="${redfinPhoto(2, 0)}"><img src="${redfinPhoto(1, 0)}">`;
      expect(extractListing(redfinPage(redfinPhoto(1), repeats), saddleUrl).photoUrls).toEqual([redfinPhoto(1), redfinPhoto(2)]);
    });

    it("keeps at most 100 photos, the lowest numbers", () => {
      const many = range(2, 130)
        .reverse()
        .map((n) => `<img src="${redfinPhoto(n, 0)}">`)
        .join("");
      const extracted = extractListing(redfinPage(redfinPhoto(1), many), saddleUrl);
      expect(extracted.photoUrls).toHaveLength(maxListingPhotos);
      expect(extracted.photoUrls).toEqual([redfinPhoto(1), ...range(2, 100).map((n) => redfinPhoto(n, 0))]);
    });

    it("takes nothing from a lookalike host", () => {
      const lookalike = `<img src="https://ssl.cdn-redfin.com.evil.example/photo/150/bigphoto/146/4041146_2_0.jpg"><img src="http://ssl.cdn-redfin.com/photo/150/bigphoto/146/4041146_3_0.jpg">`;
      expect(extractListing(redfinPage(redfinPhoto(1), lookalike), saddleUrl).photoUrls).toEqual([redfinPhoto(1)]);
    });

    it("gives a one-photo gallery for any other cover shape", () => {
      const cover = "https://ssl.cdn-redfin.com/photo/realti/saddle-creek.jpg";
      const extracted = extractListing(redfinPage(cover, body), saddleUrl);
      expect(extracted.photoUrls).toEqual([cover]);
      expect(extracted.imageUrl).toBe(cover);
    });

    it("falls back to the single image when the listing has no cover of its own", () => {
      const og = "https://ssl.cdn-redfin.com/photo/150/mbpaddedwide/146/genMid.4041146_1.jpg";
      const noCover = extractListing(redfinPage(null, body, og), saddleUrl);
      expect(noCover.photoUrls).toEqual([og]);
      expect(noCover.imageUrl).toBe(og);

      const foreignCover = extractListing(redfinPage("https://images.example.com/photo/150/bigphoto/146/4041146_1.jpg", body), saddleUrl);
      expect(foreignCover.photoUrls).toEqual([]);
      expect(foreignCover.imageUrl).toBeNull();
    });
  });

  describe("Realtor.com gallery", () => {
    it("takes propertyDetails.photos in order, with each thumbnail rewritten to the large size", () => {
      const hrefs = [realtorPhoto(1), realtorPhoto(2), realtorPhoto(3, "od-w1024_h768"), realtorPhoto(4)];
      const extracted = extractListing(realtorPage(propertyDetails({}, hrefs)), millUrl);
      expect(extracted.matched).toBe(true);
      expect(extracted.photoUrls).toEqual([realtorLarge(1), realtorLarge(2), realtorPhoto(3, "od-w1024_h768"), realtorLarge(4)]);
      expect(extracted.imageUrl).toBe(extracted.photoUrls[0]);
    });

    it("uses the details only when property_id is this listing's id", () => {
      const og = realtorPhoto(0, "od-w640_h480");
      const other = extractListing(realtorPage(propertyDetails({ property_id: "9999999999" }, [realtorPhoto(1)]), og), millUrl);
      expect(other.matched).toBe(true);
      expect(other.photoUrls).toEqual([og]);
      expect(other.imageUrl).toBe(og);

      const numeric = extractListing(realtorPage(propertyDetails({ property_id: 6123456789 }, [realtorPhoto(1)])), millUrl);
      expect(numeric.photoUrls).toEqual([realtorLarge(1)]);
    });

    it("matches by address when there is no property_id", () => {
      const og = realtorPhoto(0, "od-w640_h480");
      const byAddress = extractListing(realtorPage(propertyDetails({ property_id: undefined }, [realtorPhoto(1)])), millUrl);
      expect(byAddress.photoUrls).toEqual([realtorLarge(1)]);

      const elsewhere = extractListing(
        realtorPage(
          propertyDetails(
            { property_id: undefined, location: { address: { line: "15 Other St", city: "Concord" } } },
            [realtorPhoto(1)],
          ),
          og,
        ),
        millUrl,
      );
      expect(elsewhere.photoUrls).toEqual([og]);
    });

    it("rewrites only a listing photo's s.jpg thumbnail, not any href that ends in s.jpg", () => {
      const sized = `https://ap.rdcpix.com/${realtorHash(5)}l-m3700000005od-w480_h360s.jpg`;
      const other = "https://ap.rdcpix.com/agents/photos.jpg";
      const extracted = extractListing(realtorPage(propertyDetails({}, [realtorPhoto(1), sized, other])), millUrl);
      expect(extracted.photoUrls).toEqual([realtorLarge(1), sized, other]);
    });

    it("keeps one photo per l-m id", () => {
      const hrefs = [realtorPhoto(1), realtorPhoto(1, "od-w640_h480"), realtorPhoto(2), realtorPhoto(2)];
      expect(extractListing(realtorPage(propertyDetails({}, hrefs)), millUrl).photoUrls).toEqual([realtorLarge(1), realtorLarge(2)]);
    });

    it("keeps at most 100 photos", () => {
      const extracted = extractListing(realtorPage(propertyDetails({}, range(1, 120).map((n) => realtorPhoto(n)))), millUrl);
      expect(extracted.photoUrls).toEqual(range(1, 100).map((n) => realtorLarge(n)));
    });

    it("drops a photo off ap.rdcpix.com and keeps the rest", () => {
      const hrefs = ["https://ar.rdcpix.com/abcl-m1s.jpg", realtorPhoto(1), null, 42, "http://ap.rdcpix.com/abcl-m2s.jpg", realtorPhoto(2)];
      expect(extractListing(realtorPage(propertyDetails({}, hrefs)), millUrl).photoUrls).toEqual([realtorLarge(1), realtorLarge(2)]);
    });

    it("falls back to the single image for invalid JSON or a missing path", () => {
      const og = realtorPhoto(0, "od-w640_h480");
      const broken = page(
        meta(millUrl, og),
        jsonLd(residence("907 Old Mill Ct", "Concord")) + '<script id="__NEXT_DATA__" type="application/json">{"props":</script>',
      );
      const missing = page(meta(millUrl, og), jsonLd(residence("907 Old Mill Ct", "Concord")) + nextData({ props: { pageProps: {} } }));
      for (const html of [broken, missing]) {
        const extracted = extractListing(html, millUrl);
        expect(extracted.matched).toBe(true);
        expect(extracted.photoUrls).toEqual([og]);
        expect(extracted.imageUrl).toBe(og);
      }
    });
  });

  describe("the read result", () => {
    it("carries photoUrls on a matched read, and none on a refused one", async () => {
      const html = zillowPage(dogwoodCache([responsivePhoto(1), responsivePhoto(2)]));
      const read = await readListing(dogwoodUrl, async () => htmlResponse(html));
      expect(read).toMatchObject({ ok: true, fetched: true, matched: true, imageUrl: zillowPhoto(1), photoUrls: [zillowPhoto(1), zillowPhoto(2)] });

      const blocked = await readListing(dogwoodUrl, async () => htmlResponse("Access denied", 403));
      expect(blocked).toMatchObject({
        ok: true,
        fetched: true,
        notice: "The listing site did not return the page. The address is from the link.",
        imageUrl: null,
        photoUrls: [],
      });

      const mismatched = await readListing(dogwoodUrl, async () =>
        htmlResponse(page("", jsonLd(residence("5 Other Rd", "Mooresville")))),
      );
      expect(mismatched).toEqual({ ok: true, fetched: false, message: "The listing site did not return the page." });
    });

    it("has an empty gallery when the page has no image at all", () => {
      const extracted = extractListing(page("", jsonLd(residence("118 Dogwood Hollow Rd", "Mooresville"))), dogwoodUrl);
      expect(extracted).toMatchObject({ matched: true, imageUrl: null, photoUrls: [] });
      expect(extractListing("<html></html>")).toMatchObject({ imageUrl: null, photoUrls: [] });
    });
  });

  describe("acceptListingPhotoUrls", () => {
    it("re-checks each URL against the site's photo host, drops refusals and repeats, and keeps at most 100", () => {
      const posted = [
        zillowPhoto(1),
        "https://images.example.com/a.jpg",
        zillowPhoto(1),
        42,
        redfinPhoto(1),
        `  ${zillowPhoto(2)}  `,
        ...range(3, 140).map((n) => zillowPhoto(n)),
      ];
      const kept = acceptListingPhotoUrls(posted, "zillow");
      expect(kept).toHaveLength(100);
      expect(kept?.slice(0, 3)).toEqual([zillowPhoto(1), zillowPhoto(2), zillowPhoto(3)]);
      expect(acceptListingPhotoUrls([], "zillow")).toEqual([]);
    });

    it("is no gallery for a non-empty list whose every URL is refused, so it never stores as {}", () => {
      expect(acceptListingPhotoUrls(["https://images.example.com/a.jpg", redfinPhoto(1), 42, null], "zillow")).toBeNull();
      expect(acceptListingPhotoUrls(["https://images.example.com/a.jpg", zillowPhoto(1)], "zillow")).toEqual([zillowPhoto(1)]);
    });

    it("is no gallery at all for anything but a list, or a link that is not a listing site", () => {
      for (const raw of [undefined, null, "", zillowPhoto(1), { 0: zillowPhoto(1) }, 7]) {
        expect(acceptListingPhotoUrls(raw, "zillow")).toBeNull();
      }
      expect(acceptListingPhotoUrls([zillowPhoto(1)], "other")).toBeNull();
    });
  });
});
