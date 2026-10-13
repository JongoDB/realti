import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { getDb } from "../../lib/db/client";
import { homes, memberships } from "../../lib/db/schema";
import { getHome, listHomes, saveHome, updateHome } from "../../lib/homes/commands";
import { importHomes } from "../../lib/homes/import-list";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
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
      const path = await redirectPath(() => saveHomeAction(form));
      const homeId = path.split("/").pop() ?? "";
      expect(path).toBe(`/s/${created.searchId}/homes/${homeId}`);
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      const forged = new FormData();
      forged.set("searchId", created.searchId);
      forged.set("url", "https://www.zillow.com/homedetails/1-Elm-St-Austin-TX-78701/9_zpid/");
      forged.set("imageUrl", "https://images.evil.com/house.jpg");
      const forgedPath = await redirectPath(() => saveHomeAction(forged));
      const forgedId = forgedPath.split("/").pop() ?? "";
      expect(forgedPath).toBe(`/s/${created.searchId}/homes/${forgedId}`);
      expect(await imageOf(forgedId)).toBeNull();

      const edit = new FormData();
      edit.set("searchId", created.searchId);
      edit.set("homeId", homeId);
      edit.set("beds", "4");
      expect(await redirectPath(() => updateHomeAction(edit))).toBe(`/s/${created.searchId}/homes/${homeId}`);
      expect(await imageOf(homeId)).toBe(zillowPhoto);

      const reread = new FormData();
      reread.set("searchId", created.searchId);
      reread.set("homeId", homeId);
      reread.set("beds", "4");
      reread.set("imageUrl", zillowSecond);
      expect(await redirectPath(() => updateHomeAction(reread))).toBe(`/s/${created.searchId}/homes/${homeId}`);
      expect(await imageOf(homeId)).toBe(zillowSecond);
    });
  });
});
