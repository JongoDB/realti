import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchListingPhotosAction } from "../../app/s/[searchId]/homes/actions";
import { listCopy } from "../../lib/copy/list";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photos } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { saveHome, updateHome } from "../../lib/homes/commands";
import { refreshListingImage } from "../../lib/homes/listing-photos";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

// "https://www.zillow.com/homedetails/7-Main-St-Austin-TX-78701/7_zpid/" for home 7.
const zillow = (n: number, street = "Main-St") => `https://www.zillow.com/homedetails/${n}-${street}-Austin-TX-78701/${n}_zpid/`;
const photoFor = (n: number) => `https://photos.zillowstatic.com/fp/realti-test-${n}-cc_ft_960.jpg`;

// A listing page for the home at `url`: a JSON-LD residence with its address, a price that differs
// from what the household entered, and its photo.
function listingPage(url: string, image: string | null, street?: string) {
  const match = url.match(/homedetails\/(\d+)-([A-Za-z]+)-([A-Za-z]+)-Austin-TX-78701\//);
  const address = street ?? (match ? `${match[1]} ${match[2]} ${match[3]}` : "1 Nowhere Ln");
  const residence = {
    "@type": "SingleFamilyResidence",
    address: { streetAddress: address, addressLocality: "Austin", addressRegion: "TX", postalCode: "78701" },
    numberOfRooms: 9,
    offers: { "@type": "Offer", price: 999_999 },
    ...(image ? { image } : {}),
  };
  return `<html><head></head><body><script type="application/ld+json">${JSON.stringify(residence)}</script></body></html>`;
}

function hrefOf(input: RequestInfo | URL) {
  return input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
}

// Every listing site answers with the page for the home the link names, with its photo.
const matchingFetch = vi.fn(async (input: RequestInfo | URL) => {
  const href = hrefOf(input);
  const n = Number(href.match(/\/(\d+)_zpid/)?.[1] ?? 0);
  return new Response(listingPage(href, photoFor(n)), { status: 200 });
});

describe("docs/specs/ui-overhaul.md § Listing image: getting photos for homes saved without one", () => {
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

  // Each home's street comes from its link ("7 Main St" for home 7), so no two are duplicates.
  async function saved(url: string) {
    const n = url.match(/homedetails\/(\d+)-/)?.[1];
    const addressLine = n ? `${n} Main St` : "1 Plain St";
    const result = await saveHome(buyerId, searchId, {
      url,
      facts: { addressLine, city: "Austin", state: "TX", priceCents: 30_000_000, beds: 3 },
    });
    if (!result.ok) throw new Error(result.code);
    return result.homeId;
  }

  async function rowOf(homeId: string) {
    const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
    if (!row) throw new Error("no home");
    return row;
  }

  describe("refreshListingImage", () => {
    it("stores the read's photo and changes nothing else about the home", async () => {
      const url = zillow(7);
      const homeId = await saved(url);
      // The household corrected a fact; a backfill must never put the listing's value back.
      expect(await updateHome(partnerId, searchId, homeId, { beds: 4 })).toMatchObject({ ok: true });
      const before = await rowOf(homeId);
      expect(before.imageUrl).toBeNull();

      expect(await refreshListingImage(buyerId, searchId, homeId, matchingFetch)).toEqual({ ok: true, found: true });
      expect(matchingFetch).toHaveBeenCalledTimes(1);
      const after = await rowOf(homeId);
      expect(after.imageUrl).toBe(photoFor(7));
      expect({ ...after, imageUrl: null }).toEqual(before);
      expect(after.priceCents).toBe(30_000_000);
      expect(after.beds).toBe(4);
    });

    it("stores nothing when the site refuses, the page is another home's, or the photo is off its CDN", async () => {
      const homeId = await saved(zillow(8));
      const before = await rowOf(homeId);
      const refused = vi.fn(async () => new Response("nope", { status: 403 }));
      const otherHome = vi.fn(async (input: RequestInfo | URL) => new Response(listingPage(hrefOf(input), photoFor(9), "9 Oak St"), { status: 200 }));
      const offCdn = vi.fn(async (input: RequestInfo | URL) =>
        new Response(listingPage(hrefOf(input), "https://images.example.com/house.jpg"), { status: 200 }),
      );
      const noPhoto = vi.fn(async (input: RequestInfo | URL) => new Response(listingPage(hrefOf(input), null), { status: 200 }));
      for (const fetchImpl of [refused, otherHome, offCdn, noPhoto]) {
        expect(await refreshListingImage(buyerId, searchId, homeId, fetchImpl)).toEqual({ ok: true, found: false });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
      }
      expect(await rowOf(homeId)).toEqual(before);
    });

    it("refuses the realtor and family, and reads nothing for them", async () => {
      const homeId = await saved(zillow(10));
      for (const email of ["realtor@example.com", "family@example.com"]) {
        const { userId } = await signIn(email, mailer);
        expect(await refreshListingImage(userId, searchId, homeId, matchingFetch)).toEqual({ ok: false, code: "forbidden" });
      }
      expect(matchingFetch).not.toHaveBeenCalled();
      expect((await rowOf(homeId)).imageUrl).toBeNull();
    });

    it("leaves a plain link alone: there is no listing site to read", async () => {
      const homeId = await saved("https://example.com/listing/plain");
      expect(await refreshListingImage(buyerId, searchId, homeId, matchingFetch)).toEqual({ ok: true, found: false });
      expect(matchingFetch).not.toHaveBeenCalled();
    });
  });

  describe("fetchListingPhotosAction", () => {
    it("reads up to 12 listing-site homes with no photo, one at a time, then the rest on the next run", async () => {
      vi.stubGlobal("fetch", matchingFetch);
      for (let n = 1; n <= 14; n += 1) await saved(zillow(n));
      // Not tried: a plain link, a home that has its listing photo, and one with a photo someone took.
      await saved("https://example.com/listing/plain");
      const withImage = await saved(zillow(15));
      await getDb().update(homes).set({ imageUrl: photoFor(15) }).where(eq(homes.id, withImage));
      const withUpload = await saved(zillow(16));
      await getDb().insert(photos).values({
        homeId: withUpload,
        storageKey: "photos/test.webp",
        contentType: "image/webp",
        byteSize: 10,
        position: 0,
        uploadedByUserId: buyerId,
      });

      await signIn("partner@example.com", mailer);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 12, tried: 12 });
      expect(matchingFetch).toHaveBeenCalledTimes(12);
      expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 2, tried: 2 });
      expect(matchingFetch).toHaveBeenCalledTimes(14);
      expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 0, tried: 0 });
      expect(matchingFetch).toHaveBeenCalledTimes(14);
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

describe("the Get listing photos toast", () => {
  it("says what it found, and to try again later when a listing site held some back", () => {
    expect(listCopy.photos.found(4, 4)).toBe("Found photos for 4 homes.");
    expect(listCopy.photos.found(1, 1)).toBe("Found photos for 1 home.");
    expect(listCopy.photos.found(0, 2)).toBe(
      "Found photos for 0 of 2 homes. Listing sites limit how often Realti can read them, so try again in a few minutes.",
    );
  });
});
