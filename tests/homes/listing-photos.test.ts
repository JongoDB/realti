import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchListingPhotosAction } from "../../app/s/[searchId]/homes/actions";
import { listCopy } from "../../lib/copy/list";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photos } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { saveHome, updateHome } from "../../lib/homes/commands";
import { homesMissingListingPhotos, refreshListingPhotos } from "../../lib/homes/listing-photos";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

// "https://www.zillow.com/homedetails/7-Main-St-Austin-TX-78701/7_zpid/" for home 7.
const zillow = (n: number, street = "Main-St") => `https://www.zillow.com/homedetails/${n}-${street}-Austin-TX-78701/${n}_zpid/`;
// Home n's photo i, with a made-up 32-hex photo id.
const photoFor = (n: number, i = 0) =>
  `https://photos.zillowstatic.com/fp/${n.toString(16).padStart(16, "0")}${i.toString(16).padStart(16, "0")}-cc_ft_1536.jpg`;
const galleryFor = (n: number, count = 3) => Array.from({ length: count }, (_, i) => photoFor(n, i));

// A listing page for the home at `url`: a JSON-LD residence with its address and a price that
// differs from what the household entered, and the site's photo record (Zillow's gdpClientCache)
// with its gallery. With no photos, neither has an image.
function listingPage(url: string, gallery: string[], street?: string) {
  const match = url.match(/homedetails\/(\d+)-([A-Za-z]+)-([A-Za-z]+)-Austin-TX-78701\/(\d+)_zpid/);
  const address = street ?? (match ? `${match[1]} ${match[2]} ${match[3]}` : "1 Nowhere Ln");
  const residence = {
    "@type": "SingleFamilyResidence",
    address: { streetAddress: address, addressLocality: "Austin", addressRegion: "TX", postalCode: "78701" },
    numberOfRooms: 9,
    offers: { "@type": "Offer", price: 999_999 },
    ...(gallery[0] ? { image: gallery[0] } : {}),
  };
  const zpid = Number(match?.[4] ?? 0);
  const photoCache = {
    [`ForSalePriorityQuery{"zpid":${zpid}}`]: {
      property: {
        zpid,
        streetAddress: address,
        city: "Austin",
        responsivePhotos: gallery.map((photo) => ({ url: photo, mixedSources: { jpeg: [{ url: photo, width: 1536 }] } })),
      },
    },
  };
  const nextData = { props: { pageProps: { componentProps: { gdpClientCache: JSON.stringify(photoCache) } } } };
  return `<html><head></head><body><script type="application/ld+json">${JSON.stringify(residence)}</script><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
}

function hrefOf(input: RequestInfo | URL) {
  return input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
}

const homeNumber = (input: RequestInfo | URL) => Number(hrefOf(input).match(/\/(\d+)_zpid/)?.[1] ?? 0);

// Every listing site answers with the page for the home the link names, with its photos.
const matchingFetch = vi.fn(async (input: RequestInfo | URL) =>
  new Response(listingPage(hrefOf(input), galleryFor(homeNumber(input))), { status: 200 }),
);

describe("docs/specs/listing-gallery.md § Backfill", () => {
  let mailer: MemoryMailer;
  let buyerId: string;
  let partnerId: string;
  let searchId: string;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
    matchingFetch.mockClear();
    cache.revalidatePath.mockClear();
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const family = await insertUser("family@example.com");
    const realtor = await insertUser("realtor@example.com");
    const created = await createSearch(buyer.id, "Photos");
    if (!created.ok) throw new Error(created.code);
    buyerId = buyer.id;
    partnerId = partner.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partner.id, role: "partner" },
      { searchId, userId: family.id, role: "family" },
      { searchId, userId: realtor.id, role: "realtor" },
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Each home's street comes from its link ("7 Main St" for home 7), so no two are duplicates. Home n
  // was added n minutes after the first, so newest first is highest n first.
  async function saved(url: string) {
    const n = url.match(/homedetails\/(\d+)-/)?.[1];
    const addressLine = n ? `${n} Main St` : "1 Plain St";
    const result = await saveHome(buyerId, searchId, {
      url,
      facts: { addressLine, city: "Austin", state: "TX", priceCents: 30_000_000, beds: 3 },
    });
    if (!result.ok) throw new Error(result.code);
    const createdAt = new Date(Date.UTC(2026, 9, 1) + Number(n ?? 0) * 60_000);
    await getDb().update(homes).set({ createdAt }).where(eq(homes.id, result.homeId));
    return result.homeId;
  }

  async function rowOf(homeId: string) {
    const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
    if (!row) throw new Error("no home");
    return row;
  }

  async function upload(homeId: string) {
    await getDb().insert(photos).values({
      homeId,
      storageKey: `photos/${homeId}.webp`,
      contentType: "image/webp",
      byteSize: 10,
      position: 0,
      uploadedByUserId: buyerId,
    });
  }

  describe("refreshListingPhotos", () => {
    it("stores the read's gallery and cover and changes nothing else about the home", async () => {
      const url = zillow(7);
      const homeId = await saved(url);
      // The household corrected a fact; a backfill must never put the listing's value back.
      expect(await updateHome(partnerId, searchId, homeId, { beds: 4 })).toMatchObject({ ok: true });
      const before = await rowOf(homeId);
      expect(before).toMatchObject({ imageUrl: null, listingPhotoUrls: null });

      expect(await refreshListingPhotos(buyerId, searchId, homeId, matchingFetch)).toEqual({ ok: true, found: true, attempted: true });
      expect(matchingFetch).toHaveBeenCalledTimes(1);
      const after = await rowOf(homeId);
      expect(after.listingPhotoUrls).toEqual(galleryFor(7));
      expect(after.imageUrl).toBe(photoFor(7, 0));
      expect({ ...after, imageUrl: null, listingPhotoUrls: null }).toEqual(before);
      expect(after.priceCents).toBe(30_000_000);
      expect(after.beds).toBe(4);
      expect(after.fieldProvenance).toEqual(before.fieldProvenance);
    });

    it("stores {} for a matched read with no photos, and keeps the cover", async () => {
      const homeId = await saved(zillow(8));
      const older = "https://photos.zillowstatic.com/fp/older-cc_ft_960.jpg";
      await getDb().update(homes).set({ imageUrl: older }).where(eq(homes.id, homeId));
      const before = await rowOf(homeId);
      const noPhoto = vi.fn(async (input: RequestInfo | URL) => new Response(listingPage(hrefOf(input), []), { status: 200 }));
      const offCdn = vi.fn(async (input: RequestInfo | URL) =>
        new Response(listingPage(hrefOf(input), ["https://images.example.com/house.jpg"]), { status: 200 }),
      );
      for (const fetchImpl of [noPhoto, offCdn]) {
        expect(await refreshListingPhotos(buyerId, searchId, homeId, fetchImpl)).toEqual({ ok: true, found: false, attempted: true });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(await rowOf(homeId)).toEqual({ ...before, listingPhotoUrls: [] });
      }
    });

    it("stores nothing when the site refuses or the page is another home's, so the home stays a candidate", async () => {
      const homeId = await saved(zillow(9));
      const before = await rowOf(homeId);
      const refused = vi.fn(async () => new Response("nope", { status: 403 }));
      const otherHome = vi.fn(async (input: RequestInfo | URL) =>
        new Response(listingPage(hrefOf(input), galleryFor(99), "99 Oak St"), { status: 200 }),
      );
      for (const fetchImpl of [refused, otherHome]) {
        expect(await refreshListingPhotos(buyerId, searchId, homeId, fetchImpl)).toEqual({ ok: true, found: false, attempted: true });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
      }
      expect(await rowOf(homeId)).toEqual(before);
      expect(await homesMissingListingPhotos(searchId)).toEqual([homeId]);
    });

    it("refuses the realtor and family, and reads nothing for them", async () => {
      const homeId = await saved(zillow(10));
      for (const email of ["realtor@example.com", "family@example.com"]) {
        const { userId } = await signIn(email, mailer);
        expect(await refreshListingPhotos(userId, searchId, homeId, matchingFetch)).toEqual({ ok: false, code: "forbidden" });
      }
      expect(matchingFetch).not.toHaveBeenCalled();
      expect(await rowOf(homeId)).toMatchObject({ imageUrl: null, listingPhotoUrls: null });
    });

    it("leaves a plain link alone: there is no listing site to read", async () => {
      const homeId = await saved("https://example.com/listing/plain");
      expect(await refreshListingPhotos(buyerId, searchId, homeId, matchingFetch)).toEqual({ ok: true, found: false, attempted: false });
      expect(matchingFetch).not.toHaveBeenCalled();
      expect((await rowOf(homeId)).listingPhotoUrls).toBeNull();
    });
  });

  describe("homesMissingListingPhotos", () => {
    it("lists listing-site homes whose gallery was never read, newest first, including ones with uploads", async () => {
      const never = await saved(zillow(1));
      const withImage = await saved(zillow(2));
      await getDb().update(homes).set({ imageUrl: photoFor(2) }).where(eq(homes.id, withImage));
      const withUpload = await saved(zillow(3));
      await upload(withUpload);
      const read = await saved(zillow(4));
      await getDb().update(homes).set({ listingPhotoUrls: galleryFor(4) }).where(eq(homes.id, read));
      const empty = await saved(zillow(5));
      await getDb().update(homes).set({ listingPhotoUrls: [] }).where(eq(homes.id, empty));
      await saved("https://example.com/listing/plain");

      expect(await homesMissingListingPhotos(searchId)).toEqual([withUpload, withImage, never]);
      expect(await homesMissingListingPhotos(searchId, 2)).toEqual([withUpload, withImage]);
    });
  });

  describe("fetchListingPhotosAction", () => {
    it("reads up to 12 candidates, newest first, one at a time, then the rest on the next run", async () => {
      vi.stubGlobal("fetch", matchingFetch);
      const ids = new Map<number, string>();
      for (let n = 1; n <= 14; n += 1) ids.set(n, await saved(zillow(n)));
      // Tried too: a home with an older single image and one with a photo someone took.
      const withImage = await saved(zillow(15));
      await getDb()
        .update(homes)
        .set({ imageUrl: "https://photos.zillowstatic.com/fp/older-cc_ft_960.jpg" })
        .where(eq(homes.id, withImage));
      const withUpload = await saved(zillow(16));
      await upload(withUpload);
      // Not tried: a plain link, and homes whose gallery was already read.
      await saved("https://example.com/listing/plain");
      const read = await saved(zillow(17));
      await getDb().update(homes).set({ listingPhotoUrls: galleryFor(17) }).where(eq(homes.id, read));
      const empty = await saved(zillow(18));
      await getDb().update(homes).set({ listingPhotoUrls: [] }).where(eq(homes.id, empty));

      await signIn("partner@example.com", mailer);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 12, tried: 12 });
      expect(matchingFetch).toHaveBeenCalledTimes(12);
      expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);
      // Newest first: 16 down to 5 were read, and 4 down to 1 wait for the next run.
      expect(await homesMissingListingPhotos(searchId)).toEqual([4, 3, 2, 1].map((n) => ids.get(n)));
      expect(await rowOf(withImage)).toMatchObject({ imageUrl: photoFor(15, 0), listingPhotoUrls: galleryFor(15) });
      expect(await rowOf(withUpload)).toMatchObject({ imageUrl: photoFor(16, 0), listingPhotoUrls: galleryFor(16) });

      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 4, tried: 4 });
      expect(matchingFetch).toHaveBeenCalledTimes(16);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 0, tried: 0 });
      expect(matchingFetch).toHaveBeenCalledTimes(16);
      expect(await rowOf(read)).toMatchObject({ listingPhotoUrls: galleryFor(17) });
      expect(await rowOf(empty)).toMatchObject({ listingPhotoUrls: [] });
    });

    it("counts a read with no photos as tried, not found, and a refused read stays a candidate", async () => {
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const n = homeNumber(input);
        if (n === 1) return new Response("nope", { status: 429 });
        return new Response(listingPage(hrefOf(input), n === 2 ? [] : galleryFor(n)), { status: 200 });
      });
      vi.stubGlobal("fetch", fetchImpl);
      const refused = await saved(zillow(1));
      const noPhotos = await saved(zillow(2));
      await saved(zillow(3));

      await signIn("buyer@example.com", mailer);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 1, tried: 3 });
      expect(await rowOf(noPhotos)).toMatchObject({ listingPhotoUrls: [], imageUrl: null });
      expect(await homesMissingListingPhotos(searchId)).toEqual([refused]);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 0, tried: 1 });
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("refuses the realtor and family", async () => {
      vi.stubGlobal("fetch", matchingFetch);
      await saved(zillow(1));
      for (const email of ["realtor@example.com", "family@example.com"]) {
        await signIn(email, mailer);
        expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: false, code: "forbidden" });
      }
      expect(matchingFetch).not.toHaveBeenCalled();
    });
  });
});

describe("docs/specs/listing-gallery.md § Backfill copy", () => {
  it("names how many homes are missing listing photos", () => {
    expect(listCopy.photos.missing(1)).toBe("1 home is missing listing photos.");
    expect(listCopy.photos.missing(3)).toBe("3 homes are missing listing photos.");
    expect(listCopy.photos.get).toBe("Get listing photos");
  });

  it("says what it found, and to try again later when a listing site held some back", () => {
    expect(listCopy.photos.found(4, 4, undefined)).toBe("Found photos for 4 homes.");
    expect(listCopy.photos.found(1, 1, undefined)).toBe("Found photos for 1 home.");
    expect(listCopy.photos.found(0, 2, undefined)).toBe(
      "Found photos for 0 of 2 homes. Listing sites limit how often Realti can read them, so try again in a few minutes.",
    );
    expect(listCopy.photos.found(1, 3, undefined)).toBe(
      "Found photos for 1 of 3 homes. Listing sites limit how often Realti can read them, so try again in a few minutes.",
    );
  });
});
