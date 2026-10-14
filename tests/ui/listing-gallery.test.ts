import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import SearchPage from "../../app/s/[searchId]/page";
import { HomeImage } from "../../components/realti/home-image";
import { homeCopy } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { cardGallery, gallerySlides, listingPhotos } from "../../lib/homes/gallery";
import { resetApp } from "../helpers/db";
import { buttonNames, decode, elements, links, textContent, type Element } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { seedPhotos } from "./seed-detail";
import { seedRichHousehold } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;
type Role = "buyer" | "partner" | "family" | "realtor";

const zillowPhoto = (n: number) => `https://photos.zillowstatic.com/fp/${n.toString(16).padStart(32, "0")}-cc_ft_1536.jpg`;
const upload = (id: string) => `/api/photos/${id}`;

// Every <img> in the markup, with its attributes (React writes referrerPolicy; HTML reads it lower-cased).
function images(html: string) {
  return [...html.matchAll(/<img\b([^>]*)>/g)].map(([, source]) =>
    Object.fromEntries(
      [...(source ?? "").matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name?.toLowerCase(), decode(value ?? "")]),
    ),
  );
}

// The opening tag's attributes of the first element carrying data-slot="<slot>".
function slot(html: string, name: string) {
  const source = html.match(new RegExp(`<\\w+\\b([^>]*data-slot="${name}"[^>]*)>`))?.[1];
  if (source === undefined) return null;
  return Object.fromEntries([...source.matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, decode(value ?? "")]));
}

describe("docs/specs/listing-gallery.md", () => {
  describe("order and cover", () => {
    it("puts the listing photos first, in the site's order, then the household's in position order", () => {
      const uploads = [
        { id: "a", url: upload("a"), addedBy: "Pat", mine: false, canDelete: true },
        { id: "b", url: upload("b"), addedBy: "Bea", mine: true },
      ];
      const slides = gallerySlides([zillowPhoto(1), zillowPhoto(2)], uploads);
      expect(slides.map((slide) => [slide.kind, slide.url, slide.addedBy])).toEqual([
        ["listing", zillowPhoto(1), null],
        ["listing", zillowPhoto(2), null],
        ["photo", upload("a"), "Pat"],
        ["photo", upload("b"), "you"],
      ]);
      expect(slides.map((slide) => slide.canDelete)).toEqual([false, false, true, false]);
      // A home never read for its gallery still shows its one listing image first.
      expect(listingPhotos({ imageUrl: zillowPhoto(9), listingPhotoUrls: [] })).toEqual([zillowPhoto(9)]);
      expect(listingPhotos({ imageUrl: zillowPhoto(9), listingPhotoUrls: [zillowPhoto(1)] })).toEqual([zillowPhoto(1)]);
      expect(listingPhotos({ imageUrl: null, listingPhotoUrls: [] })).toEqual([]);
    });

    it("gives a card at most 12 photos, listing photos first, and counts the whole gallery", () => {
      const listing = Array.from({ length: 12 }, (_, index) => zillowPhoto(index + 1));
      const many = cardGallery({ imageUrl: listing[0] ?? null, listingPhotoUrls: listing, listingPhotoCount: 30, uploadedPhotos: [], uploadedPhotoCount: 2 });
      expect(many.slides).toHaveLength(12);
      expect(many.total).toBe(32);
      const mixed = cardGallery({
        imageUrl: zillowPhoto(1),
        listingPhotoUrls: [zillowPhoto(1), zillowPhoto(2)],
        listingPhotoCount: 2,
        uploadedPhotos: [{ id: "a", url: upload("a"), addedBy: "Pat", mine: false }],
        uploadedPhotoCount: 1,
      });
      expect(mixed.slides.map((slide) => slide.url)).toEqual([zillowPhoto(1), zillowPhoto(2), upload("a")]);
      expect(mixed.total).toBe(3);
      const own = cardGallery({ imageUrl: null, listingPhotoUrls: [], listingPhotoCount: 0, uploadedPhotos: [{ id: "a", url: upload("a"), addedBy: "Pat", mine: false }], uploadedPhotoCount: 1 });
      expect(own.slides.map((slide) => slide.url)).toEqual([upload("a")]);
    });

    it("covers a home with its first listing photo, credited, and with its first upload only when it has none", () => {
      const both = renderToStaticMarkup(
        createElement(HomeImage, { cover: upload("a"), imageUrl: zillowPhoto(1), source: "zillow", street: "118 Dogwood Hollow Rd" }),
      );
      expect(images(both).map((image) => image.src)).toEqual([zillowPhoto(1)]);
      expect(textContent(both)).toContain("Image via Zillow");

      const own = renderToStaticMarkup(createElement(HomeImage, { cover: upload("a"), source: "zillow", street: "118 Dogwood Hollow Rd" }));
      expect(images(own).map((image) => image.src)).toEqual([upload("a")]);
      expect(textContent(own)).not.toContain("Image via");
    });
  });

  describe("copy", () => {
    it("reads as the spec's Copy table", () => {
      expect(homeCopy.photoAlt("2210 Brantley Rd", 3, 13)).toBe("2210 Brantley Rd, photo 3 of 13");
      expect([homeCopy.previousPhoto, homeCopy.nextPhoto]).toEqual(["Previous photo", "Next photo"]);
      expect(homeCopy.seeAllPhotos(13)).toBe("See all 13 photos");
      expect(homeCopy.seeAllPhotosOf(13, "2210 Brantley Rd")).toBe("See all 13 photos of 2210 Brantley Rd");
      expect(detailCopy.allPhotos(6)).toBe("See all 6 photos");
      expect(detailCopy.allPhotos(1)).toBe("View photo");
      expect(detailCopy.viewOnSite("Zillow")).toBe("View on Zillow");
      expect(detailCopy.addedBy("Pat")).toBe("Added by Pat");
      expect(detailCopy.addedBy("you")).toBe("Added by you");
      expect(detailCopy.photoCount(3, 13)).toBe("3 / 13");
    });
  });

  describe("with the rich household", () => {
    let rich: Rich;

    beforeEach(async () => {
      await resetApp();
      rich = await seedRichHousehold();
    });

    function as(role: Role) {
      const cookie = rich.cookies[role];
      setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
    }

    async function renderList(role: Role = "buyer") {
      as(role);
      return renderToStaticMarkup(
        await SearchPage({ params: Promise.resolve({ searchId: rich.searchId }), searchParams: Promise.resolve({}) }),
      );
    }

    function card(html: string, street: string): Element {
      const found = elements(html, "article").find((item) => item.attrs["aria-label"] === street);
      if (!found) throw new Error(`no card for ${street}`);
      return found;
    }

    describe("homes list cards", () => {
      it("carries 12 of Brantley's 13 photos and a See all panel that opens the home", async () => {
        const brantley = card(await renderList(), "2210 Brantley Rd");
        const shown = images(brantley.html);
        expect(shown).toHaveLength(12);
        expect(shown.map((image) => image.alt)).toEqual(
          Array.from({ length: 12 }, (_, index) => `2210 Brantley Rd, photo ${index + 1} of 13`),
        );
        // Only the current photo and the next one load; the rest get a src when they come near.
        expect(shown.map((image) => image.src ?? null)).toEqual([
          rich.galleries.brantley[0],
          rich.galleries.brantley[1],
          ...Array.from({ length: 10 }, () => null),
        ]);
        for (const image of shown) {
          expect(image).toMatchObject({ referrerpolicy: "no-referrer", decoding: "async" });
        }
        expect(links(brantley.html)).toContainEqual({
          name: "See all 13 photos of 2210 Brantley Rd",
          href: `/s/${rich.searchId}/homes/${rich.homes.brantley}`,
        });
        expect(brantley.text).toContain("See all 13 photos");
        expect(buttonNames(brantley.html)).toEqual(expect.arrayContaining(["Previous photo", "Next photo"]));
        // 13 slides: five dots at most, and none of it read aloud.
        const dots = slot(brantley.html, "photo-dots");
        expect(dots?.["aria-hidden"]).toBe("true");
        expect(dots?.style).toContain("width:50px");
      });

      it("shows Dogwood's 6 photos with no panel, credited to Zillow, the cover first", async () => {
        const dogwood = card(await renderList(), "118 Dogwood Hollow Rd");
        const shown = images(dogwood.html);
        expect(shown.map((image) => image.alt)).toEqual(
          Array.from({ length: 6 }, (_, index) => `118 Dogwood Hollow Rd, photo ${index + 1} of 6`),
        );
        expect(shown[0]?.src).toBe(rich.images.dogwood);
        expect(dogwood.html).not.toContain('data-slot="see-all-photos"');
        expect(dogwood.text).toContain("Image via Zillow");
        expect(slot(dogwood.html, "photo-dots")?.style).toContain("width:50px");
        // Saddle Creek has one photo: no dots and no buttons to step with.
        const saddle = card(await renderList(), "42 Saddle Creek Ln");
        expect(images(saddle.html)).toHaveLength(1);
        expect(saddle.html).not.toContain('data-slot="photo-dots"');
        expect(buttonNames(saddle.html)).not.toContain("Next photo");
      });

      it("loads the cover at once on the first two cards only", async () => {
        const html = await renderList();
        const covers = elements(html, "article").map((item) => images(item.html)[0]?.loading ?? null);
        // Best fit first: Brantley, Dogwood, Saddle Creek, and Old Mill with no photo.
        expect(covers).toEqual(["eager", "eager", "lazy", null]);
      });

      it("adds the household's photos after the listing photos, and covers a home with its own photo when it has no listing photo", async () => {
        await seedPhotos(rich.homes.dogwood, rich.users.partner, 2);
        const [beas] = await seedPhotos(rich.homes.mill, rich.users.buyer, 1);
        const html = await renderList();
        const dogwood = images(card(html, "118 Dogwood Hollow Rd").html);
        expect(dogwood.map((image) => image.alt)).toHaveLength(8);
        expect(dogwood[0]?.src).toBe(rich.images.dogwood);
        expect(dogwood[7]?.alt).toBe("118 Dogwood Hollow Rd, photo 8 of 8");
        expect(dogwood[6]?.src).toBeUndefined();

        const mill = card(html, "907 Old Mill Ct");
        expect(images(mill.html).map((image) => image.src)).toEqual([upload(beas ?? "")]);
        expect(mill.text).toContain("Added by you");
        expect(mill.text).not.toContain("No photo yet.");
        const partner = card(await renderList("partner"), "907 Old Mill Ct");
        expect(partner.text).toContain("Added by Bea");

        // Brantley's listing fills the card, so its uploads only add to the count.
        await seedPhotos(rich.homes.brantley, rich.users.partner, 2);
        const brantley = card(await renderList(), "2210 Brantley Rd");
        expect(images(brantley.html)).toHaveLength(12);
        expect(links(brantley.html).map((link) => link.name)).toContain("See all 15 photos of 2210 Brantley Rd");
      });
    });
  });
});
