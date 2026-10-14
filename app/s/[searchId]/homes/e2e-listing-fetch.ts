// Test-only listing pages. The Playwright dev server runs with E2E=1 (playwright.config.ts), and
// then the listing read gets this fetch instead of the network (homes/actions.ts), so specs read
// a listing without ever reaching Zillow, Redfin, or Realtor.com. Without E2E=1 nothing imports it.

export const e2eListings = {
  // A matching page with a price, stats, and a listing image: the mockup's home.
  read: "https://www.zillow.com/homedetails/2210-Brantley-Rd-China-Grove-NC-28023/54998877_zpid/",
  readImage: "https://photos.zillowstatic.com/fp/realti-e2e-brantley-cc_ft_960.jpg",
  // Its gallery (docs/specs/listing-gallery.md § Capture), cover first.
  readPhotos: [
    "https://photos.zillowstatic.com/fp/realti-e2e-brantley-cc_ft_960.jpg",
    "https://photos.zillowstatic.com/fp/realti-e2e-brantley-2-cc_ft_960.jpg",
    "https://photos.zillowstatic.com/fp/realti-e2e-brantley-3-cc_ft_960.jpg",
  ],
  // A second matching page on another site, with its own image.
  second: "https://www.redfin.com/NC/Salisbury/42-Saddle-Creek-Ln-28146/home/98765432",
  secondImage: "https://ssl.cdn-redfin.com/photo/realti-e2e/saddle-creek.jpg",
  // The site refuses the page (403), so the address comes from the link.
  blocked: "https://www.zillow.com/homedetails/220-Ketner-Farm-Rd-China-Grove-NC-28023/2064094539_zpid/",
  // The page is for a different home, so nothing is filled.
  different: "https://www.realtor.com/realestateandhomes-detail/907-Old-Mill-Ct_Concord_NC_28025_M61234-56789",
} as const;

// Long enough for a spec to see the skeleton, and to change the link while a read is running.
const readDelayMs = 900;

// A JSON-LD residence, plus the same-home property record a listing page embeds (it carries the status)
// and, on Zillow, the photo record its gallery comes from.
function page(
  url: string,
  residence: Record<string, unknown>,
  image: string | null,
  record?: Record<string, unknown>,
  photoCache?: Record<string, unknown>,
) {
  const head = [`<meta property="og:url" content="${url}">`, image ? `<meta property="og:image" content="${image}">` : ""];
  const pageProps = photoCache ? { componentProps: { gdpClientCache: JSON.stringify(photoCache) } } : undefined;
  const embedded = record
    ? `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { property: record, pageProps } })}</script>`
    : "";
  return `<!doctype html><html><head>${head.join("")}</head><body><script type="application/ld+json">${JSON.stringify(
    residence,
  )}</script>${embedded}</body></html>`;
}

const pages: Record<string, () => string> = {
  [e2eListings.read]: () =>
    page(
      e2eListings.read,
      {
        "@type": "SingleFamilyResidence",
        address: {
          streetAddress: "2210 Brantley Rd",
          addressLocality: "China Grove",
          addressRegion: "NC",
          postalCode: "28023",
        },
        image: e2eListings.readImage,
        numberOfBedrooms: 3,
        numberOfBathroomsTotal: 2,
        floorSize: { value: 1860, unitCode: "FTK" },
        lotSize: { value: 1.2, unitText: "acres" },
        offers: { "@type": "Offer", price: 439900 },
      },
      e2eListings.readImage,
      { address: { streetAddress: "2210 Brantley Rd", city: "China Grove" }, homeStatus: "FOR_SALE" },
      {
        'ForSalePriorityQuery{"zpid":54998877}': {
          property: {
            zpid: 54998877,
            streetAddress: "2210 Brantley Rd",
            city: "China Grove",
            responsivePhotos: e2eListings.readPhotos.map((url) => ({ url, mixedSources: { jpeg: [{ url, width: 960 }] } })),
          },
        },
      },
    ),
  [e2eListings.second]: () =>
    page(
      e2eListings.second,
      {
        "@type": "SingleFamilyResidence",
        address: {
          streetAddress: "42 Saddle Creek Ln",
          addressLocality: "Salisbury",
          addressRegion: "NC",
          postalCode: "28146",
        },
        image: e2eListings.secondImage,
        numberOfBedrooms: 3,
        numberOfBathroomsTotal: 2.5,
        floorSize: { value: 2240, unitCode: "FTK" },
        offers: { "@type": "Offer", price: 489000 },
      },
      e2eListings.secondImage,
    ),
  [e2eListings.different]: () =>
    page(
      e2eListings.different,
      {
        "@type": "SingleFamilyResidence",
        address: { streetAddress: "15 Other St", addressLocality: "Kannapolis", addressRegion: "NC", postalCode: "28081" },
        offers: { "@type": "Offer", price: 250000 },
      },
      null,
    ),
};

function wait(ms: number, signal: AbortSignal | null | undefined) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

// Matches the URL with and without a trailing slash; anything unknown is refused like a block.
export async function e2eListingFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const href = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
  await wait(readDelayMs, init?.signal);
  const key = Object.keys(pages).find((url) => url.replace(/\/$/, "") === href.replace(/\/$/, ""));
  if (!key) return new Response("Access denied", { status: 403 });
  return new Response(pages[key](), { status: 200, headers: { "content-type": "text/html" } });
}
