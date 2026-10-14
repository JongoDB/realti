// A home's gallery (docs/specs/listing-gallery.md § Decisions, § Show): the listing's photos in the
// site's order, then the household's uploaded photos in position order. The cover (card, switcher,
// offer thumbnail, previews) is the first photo, so a home with no listing photos shows its first
// upload.

export type GallerySlide = {
  // Stable for the page view, so a photo that fails to load is dropped by id.
  id: string;
  kind: "listing" | "photo";
  url: string;
  // A household photo's uploader for "Added by <name>": personName, or "you" for the viewer.
  addedBy: string | null;
  canDelete: boolean;
};

export type UploadedPhoto = { id: string; url: string; addedBy: string; mine: boolean; canDelete?: boolean };

// The most photos a home's card shows; a 13th slide is the See all panel (§ Homes list cards).
export const cardPhotoCap = 12;

// The listing's photos: the stored gallery, else the single listing image of a home whose gallery
// was never read (or was read with none and kept the image it had).
export function listingPhotos(home: { imageUrl: string | null; listingPhotoUrls: readonly string[] }): string[] {
  if (home.listingPhotoUrls.length > 0) return [...home.listingPhotoUrls];
  return home.imageUrl ? [home.imageUrl] : [];
}

export function gallerySlides(listing: readonly string[], uploads: readonly UploadedPhoto[]): GallerySlide[] {
  return [
    ...listing.map((url, index) => ({ id: `listing-${index}`, kind: "listing" as const, url, addedBy: null, canDelete: false })),
    ...uploads.map((photo) => ({
      id: photo.id,
      kind: "photo" as const,
      url: photo.url,
      addedBy: photo.mine ? "you" : photo.addedBy,
      canDelete: photo.canDelete ?? false,
    })),
  ];
}

// A list card's slides, at most 12, and how many photos the home has in all. The list sends at most
// 12 listing photos and only the uploads that fit after them (lib/homes/commands.ts listHomes).
export function cardGallery(home: {
  imageUrl: string | null;
  listingPhotoUrls: readonly string[];
  listingPhotoCount: number;
  uploadedPhotos: readonly UploadedPhoto[];
  uploadedPhotoCount: number;
}): { slides: GallerySlide[]; total: number } {
  const listing = listingPhotos(home);
  const slides = gallerySlides(listing, home.uploadedPhotos).slice(0, cardPhotoCap);
  const listingTotal = home.listingPhotoUrls.length > 0 ? Math.max(home.listingPhotoCount, listing.length) : listing.length;
  return { slides, total: Math.max(slides.length, listingTotal + home.uploadedPhotoCount) };
}
