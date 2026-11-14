import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photos } from "../../lib/db/schema";
import { getHome, listHomes, saveHome, updateHome } from "../../lib/homes/commands";
import { importHomes } from "../../lib/homes/import-list";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const zillowUrl = "https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/";
const redfinUrl = "https://www.redfin.com/OH/Columbus/3548-Hines-Rd-43230/home/79705266";
const zillowPhoto = "https://photos.zillowstatic.com/fp/1a2b3c-cc_ft_960.jpg";
const zillowSecond = "https://photos.zillowstatic.com/fp/4d5e6f-cc_ft_960.jpg";

async function imageOf(homeId: string) {
  const [row] = await getDb().select({ imageUrl: homes.imageUrl }).from(homes).where(eq(homes.id, homeId));
  return row?.imageUrl;
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("stored listing image", () => {
    let buyerId: string;
    let partnerId: string;
    let familyId: string;
    let realtorId: string;
    let searchId: string;

    beforeEach(async () => {
      await resetApp();
      const buyer = await insertUser("buyer-image@example.com");
      const partner = await insertUser("partner-image@example.com");
      const family = await insertUser("family-image@example.com");
      const realtor = await insertUser("realtor-image@example.com");
      const created = await createSearch(buyer.id, "Images");
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("search");
      buyerId = buyer.id;
      partnerId = partner.id;
      familyId = family.id;
      realtorId = realtor.id;
      searchId = created.searchId;
      await getDb().insert(memberships).values([
        { searchId, userId: partnerId, role: "partner" },
        { searchId, userId: familyId, role: "family" },
        { searchId, userId: realtorId, role: "realtor" },
      ]);
    });

    async function saved(url: string, imageUrl?: unknown) {
      const result = await saveHome(buyerId, searchId, { url, imageUrl });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("save");
      return result.homeId;
    }

    it("stores a zillowstatic image for a Zillow home and keeps the duplicate rule", async () => {
      const homeId = await saved(zillowUrl, zillowPhoto);
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      const again = await saveHome(partnerId, searchId, { url: zillowUrl, imageUrl: zillowSecond });
      expect(again).toEqual({ ok: false, code: "duplicate_home", homeId });
      expect(await imageOf(homeId)).toBe(zillowPhoto);
    });

    it("stores null, not an error, for an image the allowlist refuses", async () => {
      const foreign = await saved(zillowUrl, "https://images.evil.com/house.jpg");
      expect(await imageOf(foreign)).toBeNull();

      const otherCdn = await saved(redfinUrl, zillowPhoto);
      expect(await imageOf(otherCdn)).toBeNull();

      const link = await saved("https://example.com/listing/1", zillowPhoto);
      expect(await imageOf(link)).toBeNull();

      const plain = await saved("https://example.com/listing/2", "http://photos.zillowstatic.com/a.jpg");
      expect(await imageOf(plain)).toBeNull();

      const none = await saved("https://example.com/listing/3");
      expect(await imageOf(none)).toBeNull();
    });

    it("rejects a stored image that is not https or is over 2000 characters", async () => {
      const base = {
        searchId,
        source: "zillow",
        sourceUrl: zillowUrl,
        fieldProvenance: {},
        savedByUserId: buyerId,
      };
      await expect(
        getDb().insert(homes).values({ ...base, canonicalUrl: "https://zillow.com/a", imageUrl: "http://photos.zillowstatic.com/a.jpg" }),
      ).rejects.toThrow();
      await expect(
        getDb()
          .insert(homes)
          .values({ ...base, canonicalUrl: "https://zillow.com/b", imageUrl: `https://photos.zillowstatic.com/${"a".repeat(2000)}` }),
      ).rejects.toThrow();
    });

    it("shows the image on the home and in the list to every role", async () => {
      const withImage = await saved(zillowUrl, zillowPhoto);
      const without = await saved("https://example.com/listing/plain");
      for (const actor of [buyerId, partnerId, familyId, realtorId]) {
        const detail = await getHome(actor, searchId, withImage);
        expect(detail.ok).toBe(true);
        if (!detail.ok) return;
        expect(detail.home.imageUrl).toBe(zillowPhoto);

        const plain = await getHome(actor, searchId, without);
        expect(plain.ok).toBe(true);
        if (!plain.ok) return;
        expect(plain.home.imageUrl).toBeNull();

        const listed = await listHomes(actor, searchId);
        expect(listed.ok).toBe(true);
        if (!listed.ok) return;
        expect(listed.homes.find((home) => home.id === withImage)?.imageUrl).toBe(zillowPhoto);
        expect(listed.homes.find((home) => home.id === without)?.imageUrl).toBeNull();
      }
    });

    it("replaces the image on a re-read and leaves it on a plain edit", async () => {
      const homeId = await saved(zillowUrl, zillowPhoto);

      expect(await updateHome(partnerId, searchId, homeId, { beds: 3 })).toEqual({ ok: true, homeId });
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      expect(await updateHome(partnerId, searchId, homeId, { beds: 3 }, { imageUrl: zillowSecond })).toEqual({
        ok: true,
        homeId,
      });
      expect(await imageOf(homeId)).toBe(zillowSecond);

      expect(
        await updateHome(partnerId, searchId, homeId, { beds: 3 }, { imageUrl: "https://images.evil.com/a.jpg" }),
      ).toEqual({ ok: true, homeId });
      expect(await imageOf(homeId)).toBe(zillowSecond);

      expect(await updateHome(partnerId, searchId, homeId, { beds: 3 }, { imageUrl: null })).toEqual({ ok: true, homeId });
      expect(await imageOf(homeId)).toBe(zillowSecond);

      expect(await updateHome(realtorId, searchId, homeId, {}, { imageUrl: zillowPhoto })).toEqual({
        ok: false,
        code: "forbidden",
      });
      expect(await imageOf(homeId)).toBe(zillowSecond);
    });

    it("stores the image from each read in a pasted list, and none from a refused read", async () => {
      const read = "https://www.zillow.com/homedetails/10-Main-St-Austin-TX-78701/1_zpid/";
      const refused = "https://www.zillow.com/homedetails/20-Pine-St-Austin-TX-78701/2_zpid/";
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const href = input instanceof URL ? input.href : String(input);
        if (href.includes("Pine")) return new Response("nope", { status: 403 });
        const html = `<html><head><meta property="og:url" content="${read}"><meta property="og:image" content="${zillowPhoto}"></head><body><script type="application/ld+json">${JSON.stringify(
          {
            "@type": "SingleFamilyResidence",
            address: { streetAddress: "10 Main St", addressLocality: "Austin", addressRegion: "TX", postalCode: "78701" },
            offers: { "@type": "Offer", price: 200000 },
          },
        )}</script></body></html>`;
        return new Response(html, { status: 200 });
      });
      const result = await importHomes(buyerId, searchId, `${read}\n${refused}`, fetchImpl);
      expect(result).toMatchObject({ ok: true, added: 2 });
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      expect(rows.find((row) => row.canonicalUrl.includes("10-Main-St"))?.imageUrl).toBe(zillowPhoto);
      expect(rows.find((row) => row.canonicalUrl.includes("20-Pine-St"))?.imageUrl).toBeNull();
    });
  });

  describe("posted image field", () => {
    it("re-validates the posted image on save and keeps it unless a re-read sends one", async () => {
      const { mailer } = await resetApp();
      const { userId } = await signIn("buyer-form-image@example.com", mailer);
      const created = await createSearch(userId, "Form images");
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const form = new FormData();
      form.set("searchId", created.searchId);
      form.set("url", zillowUrl);
      form.set("imageUrl", zillowPhoto);
      const saved = await saveHomeAction(null, form);
      if (!saved?.ok) throw new Error("save failed");
      const homeId = saved.homeId;
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      const forged = new FormData();
      forged.set("searchId", created.searchId);
      forged.set("url", "https://www.zillow.com/homedetails/1-Elm-St-Austin-TX-78701/9_zpid/");
      forged.set("imageUrl", "https://images.evil.com/house.jpg");
      const forgedSaved = await saveHomeAction(null, forged);
      if (!forgedSaved?.ok) throw new Error("forged save failed");
      expect(await imageOf(forgedSaved.homeId)).toBeNull();

      const edit = new FormData();
      edit.set("searchId", created.searchId);
      edit.set("homeId", homeId);
      edit.set("beds", "4");
      expect(await updateHomeAction(null, edit)).toEqual({ ok: true, homeId });
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      const reread = new FormData();
      reread.set("searchId", created.searchId);
      reread.set("homeId", homeId);
      reread.set("beds", "4");
      reread.set("imageUrl", zillowSecond);
      expect(await updateHomeAction(null, reread)).toEqual({ ok: true, homeId });
      expect(await imageOf(homeId)).toBe(zillowSecond);
    });
  });
});

// "https://photos.zillowstatic.com/fp/<32 hex>-cc_ft_1536.jpg" for gallery photo n.
const galleryPhoto = (n: number) => `https://photos.zillowstatic.com/fp/${n.toString(16).padStart(32, "0")}-cc_ft_1536.jpg`;
const gallery = (count: number, from = 1) => Array.from({ length: count }, (_, index) => galleryPhoto(from + index));

async function storedOf(homeId: string) {
  const [row] = await getDb()
    .select({ imageUrl: homes.imageUrl, listingPhotoUrls: homes.listingPhotoUrls })
    .from(homes)
    .where(eq(homes.id, homeId));
  return row;
}

describe("docs/specs/listing-gallery.md", () => {
  describe("stored listing gallery", () => {
    let buyerId: string;
    let partnerId: string;
    let familyId: string;
    let realtorId: string;
    let searchId: string;

    beforeEach(async () => {
      await resetApp();
      const buyer = await insertUser("buyer-gallery@example.com");
      const partner = await insertUser("partner-gallery@example.com");
      const family = await insertUser("family-gallery@example.com");
      const realtor = await insertUser("realtor-gallery@example.com");
      const created = await createSearch(buyer.id, "Galleries");
      if (!created.ok) throw new Error("search");
      buyerId = buyer.id;
      partnerId = partner.id;
      familyId = family.id;
      realtorId = realtor.id;
      searchId = created.searchId;
      await getDb().insert(memberships).values([
        { searchId, userId: partnerId, role: "partner" },
        { searchId, userId: familyId, role: "family" },
        { searchId, userId: realtorId, role: "realtor" },
      ]);
    });

    async function saved(url: string, input: { imageUrl?: unknown; photoUrls?: unknown } = {}) {
      const result = await saveHome(buyerId, searchId, { url, ...input });
      if (!result.ok) throw new Error(result.code);
      return result.homeId;
    }

    it("saves the read's gallery and sets the cover to its first photo", async () => {
      const homeId = await saved(zillowUrl, { imageUrl: zillowPhoto, photoUrls: gallery(3) });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(1), listingPhotoUrls: gallery(3) });
    });

    it("drops gallery URLs the allowlist refuses, repeats, and anything past 100", async () => {
      const posted = [
        "https://images.evil.com/a.jpg",
        galleryPhoto(1),
        "http://photos.zillowstatic.com/fp/a.jpg",
        galleryPhoto(1),
        42,
        ...gallery(120, 2),
      ];
      const homeId = await saved(zillowUrl, { photoUrls: posted });
      const stored = await storedOf(homeId);
      expect(stored?.listingPhotoUrls).toEqual(gallery(100));
      expect(stored?.imageUrl).toBe(galleryPhoto(1));
    });

    it("stores {} for a read with no photos, and nothing when no read was posted", async () => {
      const empty = await saved(zillowUrl, { imageUrl: null, photoUrls: [] });
      expect(await storedOf(empty)).toEqual({ imageUrl: null, listingPhotoUrls: [] });

      // A posted list whose every URL is refused is no read, so the home stays a Get listing
      // photos candidate instead of reading as a page with no photos.
      const refused = await saved(redfinUrl, { photoUrls: ["https://images.evil.com/a.jpg", galleryPhoto(1)] });
      expect(await storedOf(refused)).toEqual({ imageUrl: null, listingPhotoUrls: null });

      const unread = await saved("https://www.zillow.com/homedetails/1-Elm-St-Austin-TX-78701/9_zpid/", { imageUrl: zillowPhoto });
      expect(await storedOf(unread)).toEqual({ imageUrl: zillowPhoto, listingPhotoUrls: null });

      const notAList = await saved("https://www.zillow.com/homedetails/2-Elm-St-Austin-TX-78701/8_zpid/", {
        photoUrls: galleryPhoto(1),
      });
      expect(await storedOf(notAList)).toEqual({ imageUrl: null, listingPhotoUrls: null });

      const link = await saved("https://example.com/listing/1", { photoUrls: gallery(2) });
      expect(await storedOf(link)).toEqual({ imageUrl: null, listingPhotoUrls: null });
    });

    it("keeps a URL with commas and braces intact", async () => {
      const odd = "https://photos.zillowstatic.com/fp/a.jpg?w={1},{2}&q=a,b";
      const homeId = await saved(zillowUrl, { photoUrls: [odd, galleryPhoto(1)] });
      expect((await storedOf(homeId))?.listingPhotoUrls).toEqual([odd, galleryPhoto(1)]);
    });

    it("rejects a stored gallery of 101 photos and takes 100", async () => {
      const base = { searchId, source: "zillow", sourceUrl: zillowUrl, fieldProvenance: {}, savedByUserId: buyerId };
      await expect(
        getDb().insert(homes).values({ ...base, canonicalUrl: "https://zillow.com/a", listingPhotoUrls: gallery(101) }),
      ).rejects.toThrow();
      await expect(
        getDb().insert(homes).values({ ...base, canonicalUrl: "https://zillow.com/b", listingPhotoUrls: gallery(100) }),
      ).resolves.toBeDefined();
    });

    it("shows the gallery on the home and in the list to every role, and drops an element the allowlist refuses", async () => {
      const homeId = await saved(zillowUrl, { photoUrls: gallery(14) });
      const stored = [galleryPhoto(1), "https://images.evil.com/a.jpg", ...gallery(13, 2)];
      await getDb().update(homes).set({ listingPhotoUrls: stored }).where(eq(homes.id, homeId));
      const empty = await saved(redfinUrl, { photoUrls: [] });
      const unread = await saved("https://www.zillow.com/homedetails/1-Elm-St-Austin-TX-78701/9_zpid/");
      const link = await saved("https://example.com/listing/plain");
      for (const actor of [buyerId, partnerId, familyId, realtorId]) {
        const detail = await getHome(actor, searchId, homeId);
        if (!detail.ok) throw new Error(detail.code);
        expect(detail.home.listingPhotoUrls).toEqual(gallery(14));
        const none = await getHome(actor, searchId, unread);
        if (!none.ok) throw new Error(none.code);
        expect(none.home.listingPhotoUrls).toEqual([]);

        const listed = await listHomes(actor, searchId);
        if (!listed.ok) throw new Error(listed.code);
        const item = (id: string) => listed.homes.find((home) => home.id === id);
        // A card shows at most 12 photos (§ Homes list cards), so the list sends no more.
        expect(item(homeId)).toMatchObject({ listingPhotoUrls: gallery(12), listingPhotoCount: 14, missingListingPhotos: false });
        expect(item(empty)).toMatchObject({ listingPhotoUrls: [], listingPhotoCount: 0, missingListingPhotos: false });
        expect(item(unread)).toMatchObject({ listingPhotoUrls: [], listingPhotoCount: 0, missingListingPhotos: true });
        expect(item(link)).toMatchObject({ listingPhotoUrls: [], listingPhotoCount: 0, missingListingPhotos: false });
      }
    });

    // The card's gallery is listing photos first, then uploads, 12 in all (§ Homes list cards).
    it("sends a card only the uploads that fit after the listing photos, each with who added it", async () => {
      const full = await saved(zillowUrl, { photoUrls: gallery(12) });
      const short = await saved(redfinUrl);
      const upload = (homeId: string, position: number, uploadedByUserId: string) =>
        getDb()
          .insert(photos)
          .values({ homeId, storageKey: `homes/${homeId}/${position}`, contentType: "image/webp", byteSize: 10, position, uploadedByUserId })
          .returning({ id: photos.id });
      await upload(full, 0, partnerId);
      const [pats] = await upload(short, 0, partnerId);
      const [beas] = await upload(short, 1, buyerId);
      const listed = await listHomes(buyerId, searchId);
      if (!listed.ok) throw new Error(listed.code);
      const item = (id: string) => listed.homes.find((home) => home.id === id);
      expect(item(full)).toMatchObject({ uploadedPhotos: [], uploadedPhotoCount: 1, listingPhotoCount: 12 });
      expect(item(short)?.uploadedPhotos).toEqual([
        { id: pats?.id, url: `/api/photos/${pats?.id}`, addedBy: "partner-gallery", mine: false },
        { id: beas?.id, url: `/api/photos/${beas?.id}`, addedBy: "buyer-gallery", mine: true },
      ]);
      const detail = await getHome(buyerId, searchId, short);
      if (!detail.ok) throw new Error(detail.code);
      expect(detail.home.photos.map((photo) => [photo.addedBy, photo.mine])).toEqual([
        ["partner-gallery", false],
        ["buyer-gallery", true],
      ]);
    });

    describe("docs/specs/ci-hardening.md · RLT-31 bounded card uploads", () => {
      it("keeps the full upload count and position-zero cover when only two uploads fit", async () => {
        const homeId = await saved(zillowUrl, { photoUrls: gallery(10) });
        // Insert out of order so cover and slide order must come from position.
        const uploaded = await getDb().insert(photos).values([4, 3, 2, 1, 0].map(position => ({
          homeId,
          storageKey: `homes/${homeId}/${position}`,
          contentType: "image/webp",
          byteSize: 10,
          position,
          uploadedByUserId: partnerId,
        }))).returning({ id: photos.id, position: photos.position });
        const byPosition = new Map(uploaded.map(photo => [photo.position, photo.id]));

        const listed = await listHomes(buyerId, searchId);
        if (!listed.ok) throw new Error(listed.code);
        const item = listed.homes.find(home => home.id === homeId);
        expect(item).toMatchObject({
          listingPhotoCount: 10,
          uploadedPhotoCount: 5,
          coverPhotoUrl: `/api/photos/${byPosition.get(0)}`,
        });
        expect(item?.uploadedPhotos.map(photo => photo.id)).toEqual([byPosition.get(0), byPosition.get(1)]);
      });
    });

    it("replaces the gallery and cover only on a re-read", async () => {
      const homeId = await saved(zillowUrl, { photoUrls: gallery(3) });

      expect(await updateHome(partnerId, searchId, homeId, { beds: 3 })).toEqual({ ok: true, homeId });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(1), listingPhotoUrls: gallery(3) });

      // A re-read that only carries an image (an older form) leaves the gallery.
      expect(await updateHome(partnerId, searchId, homeId, {}, { imageUrl: zillowSecond })).toEqual({ ok: true, homeId });
      expect(await storedOf(homeId)).toEqual({ imageUrl: zillowSecond, listingPhotoUrls: gallery(3) });

      expect(
        await updateHome(partnerId, searchId, homeId, {}, { imageUrl: zillowPhoto, photoUrls: ["https://images.evil.com/a.jpg", ...gallery(2, 5)] }),
      ).toEqual({ ok: true, homeId });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(5), listingPhotoUrls: gallery(2, 5) });

      // A re-read whose every posted URL is refused counts as no read: the gallery and cover stay.
      expect(
        await updateHome(partnerId, searchId, homeId, {}, { imageUrl: null, photoUrls: ["https://images.evil.com/a.jpg"] }),
      ).toEqual({ ok: true, homeId });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(5), listingPhotoUrls: gallery(2, 5) });

      // A fresh read with no photos stores {} and keeps the cover.
      expect(await updateHome(partnerId, searchId, homeId, {}, { imageUrl: null, photoUrls: [] })).toEqual({ ok: true, homeId });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(5), listingPhotoUrls: [] });

      expect(await updateHome(realtorId, searchId, homeId, {}, { photoUrls: gallery(2) })).toEqual({ ok: false, code: "forbidden" });
      expect(await updateHome(familyId, searchId, homeId, {}, { photoUrls: gallery(2) })).toEqual({ ok: false, code: "forbidden" });
      expect(await storedOf(homeId)).toEqual({ imageUrl: galleryPhoto(5), listingPhotoUrls: [] });
    });

    it("stores each read's gallery from a pasted list, and none from a refused or mismatched read", async () => {
      const read = "https://www.zillow.com/homedetails/10-Main-St-Austin-TX-78701/1_zpid/";
      const refused = "https://www.zillow.com/homedetails/20-Pine-St-Austin-TX-78701/2_zpid/";
      const mismatched = "https://www.zillow.com/homedetails/30-Oak-St-Austin-TX-78701/3_zpid/";
      const residence = (street: string) => ({
        "@type": "SingleFamilyResidence",
        address: { streetAddress: street, addressLocality: "Austin", addressRegion: "TX", postalCode: "78701" },
        offers: { "@type": "Offer", price: 200000 },
      });
      const cache = {
        'ForSalePriorityQuery{"zpid":1}': {
          property: {
            zpid: 1,
            streetAddress: "10 Main St",
            city: "Austin",
            responsivePhotos: gallery(3).map((url) => ({ url, mixedSources: { jpeg: [{ url, width: 1536 }] } })),
          },
        },
      };
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const href = input instanceof URL ? input.href : String(input);
        if (href.includes("Pine")) return new Response("nope", { status: 403 });
        const street = href.includes("Oak") ? "99 Elsewhere Rd" : "10 Main St";
        const html = `<html><head><meta property="og:url" content="${href}"><meta property="og:image" content="${zillowPhoto}"></head><body><script type="application/ld+json">${JSON.stringify(
          residence(street),
        )}</script><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: { pageProps: { componentProps: { gdpClientCache: JSON.stringify(cache) } } },
        })}</script></body></html>`;
        return new Response(html, { status: 200 });
      });
      const result = await importHomes(buyerId, searchId, `${read}\n${refused}\n${mismatched}`, fetchImpl);
      expect(result).toMatchObject({ ok: true, added: 3 });
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      const row = (street: string) => rows.find((item) => item.canonicalUrl.includes(street));
      expect(row("10-Main-St")).toMatchObject({ imageUrl: galleryPhoto(1), listingPhotoUrls: gallery(3) });
      expect(row("20-Pine-St")).toMatchObject({ imageUrl: null, listingPhotoUrls: null });
      expect(row("30-Oak-St")).toMatchObject({ imageUrl: null, listingPhotoUrls: null });
    });
  });

  describe("posted gallery field", () => {
    it("re-validates every posted URL on save and on a re-read, and ignores a field that is not a list", async () => {
      const { mailer } = await resetApp();
      const { userId } = await signIn("buyer-form-gallery@example.com", mailer);
      const created = await createSearch(userId, "Form galleries");
      if (!created.ok) throw new Error("search");
      const searchId = created.searchId;

      const form = new FormData();
      form.set("searchId", searchId);
      form.set("url", zillowUrl);
      form.set("imageUrl", zillowPhoto);
      form.set("photoUrls", JSON.stringify(["https://images.evil.com/a.jpg", ...gallery(2)]));
      const saved = await saveHomeAction(null, form);
      if (!saved?.ok) throw new Error("save failed");
      expect(await storedOf(saved.homeId)).toEqual({ imageUrl: galleryPhoto(1), listingPhotoUrls: gallery(2) });

      const refused = JSON.stringify(["https://images.evil.com/a.jpg", "http://photos.zillowstatic.com/fp/a.jpg"]);
      for (const [n, raw] of [[9, "{not json"], [8, JSON.stringify({ 0: galleryPhoto(1) })], [7, ""], [6, refused]] as const) {
        const odd = new FormData();
        odd.set("searchId", searchId);
        odd.set("url", `https://www.zillow.com/homedetails/${n}-Elm-St-Austin-TX-78701/${n}_zpid/`);
        odd.set("photoUrls", raw);
        const oddSaved = await saveHomeAction(null, odd);
        if (!oddSaved?.ok) throw new Error("odd save failed");
        expect(await storedOf(oddSaved.homeId), raw).toEqual({ imageUrl: null, listingPhotoUrls: null });
      }

      const edit = new FormData();
      edit.set("searchId", searchId);
      edit.set("homeId", saved.homeId);
      edit.set("beds", "4");
      expect(await updateHomeAction(null, edit)).toEqual({ ok: true, homeId: saved.homeId });
      expect(await storedOf(saved.homeId)).toEqual({ imageUrl: galleryPhoto(1), listingPhotoUrls: gallery(2) });

      const reread = new FormData();
      reread.set("searchId", searchId);
      reread.set("homeId", saved.homeId);
      reread.set("beds", "4");
      reread.set("imageUrl", galleryPhoto(7));
      reread.set("photoUrls", JSON.stringify(gallery(3, 7)));
      expect(await updateHomeAction(null, reread)).toEqual({ ok: true, homeId: saved.homeId });
      expect(await storedOf(saved.homeId)).toEqual({ imageUrl: galleryPhoto(7), listingPhotoUrls: gallery(3, 7) });
    });
  });
});
