import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeImage } from "../../components/realti/home-image";
import { cardGallery, gallerySlides, listingPhotos } from "../../lib/homes/gallery";
import { decode, textContent } from "../helpers/html";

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
});
