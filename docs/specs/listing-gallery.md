# Listing photo gallery

| | |
| --- | --- |
| **Status** | Design approved in chat on 2026-10-14 ("Full listing gallery", listing photos first). Spec awaiting approval. |
| **Spec path** | `docs/specs/listing-gallery.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/ui-overhaul.md` (§ Listing image, § Home detail, § Homes list), `docs/specs/decision-room.md` (address rules) |
| **Supersedes** | In `ui-overhaul.md` § Listing image: "Nothing else is fetched to get it" stays true, but the read now keeps every photo of the home instead of one, and "Uploaded photos take precedence" is reversed. The Backfill bullet is replaced by § Backfill below. |

## Problem

A home shows one listing photo. Zillow, Redfin, and Realtor.com show every photo of a home, swipeable on the list and in a full-screen gallery on the home page, and people expect the same. The photos are already in the listing page Realti reads once per home. Realti keeps only the first.

The owner accepted on 2026-10-14 that showing a listing's full photo set, hotlinked from the listing site's photo host and never copied, carries more copyright and terms-of-use risk than a single preview image. Realti stays invite-only, and every photo stays credited to its site.

## Decisions

- **Same single read.** The gallery comes from the page the listing read already fetches (`lib/listings/fetch-listing.ts`, identified agent, 1.5 MB cap, 8 s budget). No extra request goes to a listing site. Photos load in the viewer's browser straight from the site's photo host, as the single image does today (`referrerpolicy="no-referrer"`, never `next/image`, never Blob).
- **Only this home's photos.** Pages also carry photos of nearby and similar homes. Each site's gallery is taken only from the record that the read already matched to the home (rules below). When that record can't be found or parsed, the gallery is the single image that today's rules pick, and the read still succeeds.
- **Same allowlist.** Every gallery URL passes `acceptListingImageUrl` (https, no credentials or port, at most 2000 characters, plain ASCII, host exactly `photos.zillowstatic.com`, `ssl.cdn-redfin.com`, or `ap.rdcpix.com` for the home's source).
- **Listing photos first.** The gallery is the listing photos in the site's order, then the household's uploaded photos in `position` order. The cover (card, switcher, offer thumbnail, previews) is the first gallery photo. This reverses today's "uploaded photos take precedence". A home with no listing photos shows its first uploaded photo, as today.
- **At most 100 listing photos per home.** Observed listings carry 50. The list page sends at most 12 per card (§ Homes list cards).

## Capture

`ListingExtract` (`lib/listings/extract.ts`) gains `photoUrls: string[]`, in site order, de-duplicated by photo identity, each accepted by the allowlist, at most 100. `imageUrl` stays and equals `photoUrls[0]` whenever `photoUrls` is non-empty. Otherwise `imageUrl` comes from today's rules and `photoUrls` is `[imageUrl]`, or `[]` when there is no image.

The structures below were confirmed on 2026-10-14 against the same home on all three sites (each had 50 photos in the server-rendered HTML). Tests use synthetic fixtures with these shapes, not copies of listing pages.

**Zillow.**
- Path: `<script id="__NEXT_DATA__" type="application/json">` → `props.pageProps.componentProps.gdpClientCache`. That value is a JSON string; parse it.
- Its values are keyed by query names such as `ForSalePriorityQuery{"zpid":…}`. Take the value whose `property.zpid` equals the zpid in the read URL (`<digits>_zpid`), and whose `property.streetAddress` and `property.city` match the home by the address rules in `decision-room.md`.
- Its `property.responsivePhotos` array is the gallery, in order.
- For each photo, take the `mixedSources.jpeg` entry with the largest `width` that is at most 1536. If none qualifies, take the photo's `url`.
- Identity is the 32-hex hash after `/fp/`.

**Redfin.**
- Start from the cover that today's residence rule picks: the matched `RealEstateListing` JSON-LD `image`, for example `https://ssl.cdn-redfin.com/photo/150/bigphoto/692/1237692_1.jpg`.
- When it has the shape `/photo/<a>/bigphoto/<b>/<mls>_<n>(_<v>)?.jpg`, the gallery is every URL in the HTML with the same `/photo/<a>/bigphoto/<b>/` and the same `<mls>_` prefix. This includes JSON-escaped forms with `\/`, unescaped before matching.
- De-duplicate by `<n>`, keeping the first form seen, and order by `<n>` ascending.
- Any other cover shape gives a one-photo gallery.
- Identity is `<mls>_<n>`.

**Realtor.com.**
- Path: `__NEXT_DATA__` → `props.pageProps.initialReduxState.propertyDetails`.
- Use it only when it names this home:
  - its `property_id` equals the digits of the read URL's `_M<5 digits>-<5 digits>` id, or
  - when there is no `property_id`, its address line and city match the home by the address rules.
- The gallery is `propertyDetails.photos[].href`, in order.
- An `href` ending in `s.jpg` (a 120×80 thumbnail) is rewritten to end in `rd-w1280_h960.jpg`. This returns the original photo at most 1280×960 and never upscales (checked 2026-10-14). Other `href`s are kept as they are.
- Identity is the `href` up to and including `l-m<digits>`.

**Parse failures.** Invalid JSON, a missing path, or no matching record gives the fallback above. A thrown error inside gallery extraction is caught and never fails the read. A gallery URL that fails the allowlist is dropped and the rest are kept.

## Store

- **Column.** New nullable column `homes.listing_photo_urls text[]`, migration `0009_listing_photos`.
  - `null` means the gallery was never read; these are the backfill candidates.
  - `{}` means it was read and the page had no photos.
  - Check: `listing_photo_urls is null or cardinality(listing_photo_urls) <= 100`.
- **Validation.** Each element is validated by `acceptListingImageUrl` on write. Read DTOs (`lib/homes/dto.ts`) re-validate every element and drop failures, as `listingImageUrl` does for `image_url`.
- **Cover sync.** Whenever a non-empty gallery is written, `image_url` is set to its first element in the same statement.
- **Writers.**
  - `saveHome` and bulk import (`lib/homes/import-list.ts`) write both from the read.
  - `updateHome` writes both only when the edit carried a fresh read (Edit facts → "Read this listing again"), the same rule `image_url` follows today.
  - A blocked or mismatched read writes neither column.
  - The add and edit forms carry `photoUrls` from the read as a hidden field. The server re-validates every element and never trusts the count.

## Backfill

Replaces `ui-overhaul.md` § Listing image › Backfill.

- **Candidates.** Homes with `source` in Zillow, Redfin, or Realtor.com and `listing_photo_urls is null`, newest first. Homes with uploaded photos are included.
- **The notice** on the homes list, for buyer and partner only, appears when there is at least one candidate:
  - "1 home is missing listing photos."
  - "<N> homes are missing listing photos."
  - Button: Get listing photos.
- **A run** (`fetchListingPhotosAction`) reads up to 12 candidates one at a time with the same single read (`refreshListingImage`, renamed `refreshListingPhotos`):
  - A matched read writes `listing_photo_urls`, and `image_url` when the gallery is non-empty. It never writes a fact or its provenance.
  - A matched read with no photos writes `{}` and leaves `image_url` as it is.
  - A blocked, failed, or mismatched read writes nothing, so the home stays a candidate.
  - Realtor and family get no button, and the command returns `forbidden`.
- **Toast.**
  - "Found photos for <X> of <Y> homes." When some were missed, it adds "Listing sites limit how often Realti can read them, so try again in a few minutes."
  - "Found photos for <Y> homes." when every candidate got photos.
  - A home that read as `{}` counts as tried, not found.

## Show

All listing-photo `<img>` elements keep `referrerpolicy="no-referrer"`, `decoding="async"`, and the credit rule. A photo that fails to load is removed from the gallery it is in for that page view: counts and dots update, and the next photo moves up. When every photo fails, the placeholder from `ui-overhaul.md` shows.

**Credit and captions.** Each slide credits its own source. On the desktop mosaic, only the cover's tile shows its credit, plus any tile whose credit differs from the cover's (such as "Added by Kaja"), so one site isn't credited five times. The viewer credits every photo.
- Listing photo: "Image via Zillow" (or Redfin, Realtor.com), from `homeCopy.imageCredit`.
- Household photo: "Added by <name>", or "Added by you" for the viewer, using `personName`.

### Homes list cards

- **Data.** A card carries up to 12 gallery photos: listing photos first, then uploaded. When the home has more than 12, the 13th slide is a "See all <N> photos" panel (ground tint, house glyph) that opens the home.
- **Phone.**
  - The photo box is a horizontal CSS scroll-snap strip. A horizontal swipe changes the photo; a vertical drag scrolls the page.
  - A tap that did not move more than 10px opens the home, as the card does today.
- **Hover-capable pointers (`@media (hover: hover)`).**
  - Previous and next buttons, 32px circles at the vertical middle of the photo, appear on card hover and on keyboard focus within the card.
  - They are labeled "Previous photo" and "Next photo", and each is hidden at its end of the strip.
  - Clicking them never opens the home.
- **Dots.**
  - At most 5 dots at the bottom center, `aria-hidden`. The current dot is solid.
  - With more than 5 slides, the dots window slides so the current dot is shown, and the end dots render smaller when more slides lie beyond them.
- **Alt text.** "<street>, photo <i> of <n>". The panel's link name is "See all <N> photos of <street>".
- **Loading.** Only the current slide and the next one have a `src`. Others get theirs when they come within one slide of the current one. The first slide keeps `loading="lazy"` except on the first two cards.
- **State.** The strip resets to the cover when the list re-sorts or filters.

### Home page

- **Phone hero** (`photo-gallery.tsx`). The existing 292px scroll-snap strip shows every gallery slide. The count pill reads "<i> / <n>", and the credit pill follows the current slide. Back, Share, and More stay. Tapping a slide opens the viewer at that slide.
- **Desktop mosaic.** It replaces the 420px single banner and keeps its height and rounding. Clicking a tile opens the viewer at that photo. Layout by gallery size:
  - 1 photo: one tile, as today.
  - 2 photos: two equal columns.
  - 3–4 photos: the cover in the left half, and a right column with the next two stacked.
  - 5 or more: the cover in the left half, and a 2×2 grid of photos 2–5 on the right.
- **Mosaic buttons.**
  - With more than one photo, "See all <N> photos" (`detailCopy.allPhotos`, replacing "All N photos") sits at the bottom right of the last tile.
  - With one photo, the button reads "View photo".
  - Add photos stays for buyer and partner.
- **Viewer** (the existing full-screen Radix Dialog). It opens at the clicked slide and keeps Back-to-close (`useBackCloses`) and focus return.
  - Header: "<i> / <n>" and Close.
  - Navigation: swipe, the previous and next buttons (shown on hover-capable pointers), and the Left and Right arrow keys.
  - Each slide shows its credit. Listing slides add "View on <site>", which opens `source_url` in a new tab with `rel="noopener noreferrer"`.
  - At 768px and wider, a thumbnail strip sits under the photo (64px tall, current outlined, lazy). Selecting a thumbnail jumps to it.
  - Household slides keep Delete (buyer and partner, with a confirm), and upload stays.
  - `prefers-reduced-motion` jumps between slides instead of smooth-scrolling.
- **Other surfaces** (switcher card, offer thumbnail, add and edit preview) show only the cover.

## Copy

| Key | Text |
| --- | --- |
| `listCopy.photos.missing` | "1 home is missing listing photos." / "<N> homes are missing listing photos." |
| `listCopy.photos.get` | Get listing photos |
| `listCopy.photos.found` | As in § Backfill |
| `homeCopy.photoAlt` | "<street>, photo <i> of <n>" |
| `homeCopy.previousPhoto` / `nextPhoto` | Previous photo / Next photo |
| `homeCopy.seeAllPhotos` | "See all <N> photos" |
| `detailCopy.allPhotos` | "See all <N> photos" (one photo: "View photo") |
| `detailCopy.viewOnSite` | "View on <site>" |
| `detailCopy.addedBy` | "Added by <name>" / "Added by you" |

## Testing

Each test's `describe` names `docs/specs/listing-gallery.md`.

- **Extraction (`tests/listings/listing-gallery.test.ts`).** Synthetic pages for each site cover:
  - the full gallery in order
  - another home's photos on the same page are excluded (a Zillow cache entry with a different zpid, a Redfin bigphoto with a different MLS prefix, a Realtor.com page whose `property_id` differs)
  - de-duplication by identity
  - size choice (Zillow 1536, Realtor.com `s.jpg` rewrite)
  - the 100 cap
  - off-allowlist URLs dropped
  - invalid JSON or a missing path falling back to the single image
  - `imageUrl === photoUrls[0]`
- **Commands.**
  - `saveHome`, import, and `updateHome` write both columns, and never from a blocked or mismatched read.
  - The column check rejects 101 elements.
  - The DTO drops an off-allowlist element.
  - Backfill: candidates are `null` only; `{}` is stored for a matched read with no photos; a blocked read stays `null`; facts and provenance are unchanged; realtor and family get `forbidden`; at most 12 per run; the toast copy.
- **UI (server-rendered).**
  - Order is listing photos then uploaded, and the cover follows it.
  - A card carries 12 photos plus the "See all" panel.
  - Mosaic layouts for 1, 2, 3, and 5 photos.
  - Credits and "Added by" per slide.
  - The notice copy.
- **Playwright** (`tests/ui/`, 390×844 and 1280×800).
  - Swiping a card strip changes the photo and does not open the home.
  - Desktop card arrows step through photos and hide at the ends.
  - Mosaic → "See all <N> photos" → the viewer, where arrow keys step and Esc returns focus.
  - A broken photo is skipped.
  - The rich seed gets galleries (Dogwood 6 photos, Brantley 13), routed to the mockup SVG assets as today.
  - axe stays clean.

## PR plan

Branches stack on `feature/ui-overhaul-integration`. Each PR starts with failing tests that name this spec and is done when `npm test`, `npm run typecheck`, `npm run lint`, `next build`, and the Playwright suite pass.

1. **feat: capture listing galleries.** Extraction per site, `photoUrls` on the read result, migration `0009_listing_photos`, the write paths, the form hidden field, DTO re-validation, and the backfill and notice changes.
2. **feat: show listing galleries.** The gallery order and cover rule in `HomeImage` and the slide builder, card carousels, the desktop mosaic, viewer upgrades (count, thumbnails, keys, credit, View on site, failed-photo removal), and copy.

**Production rollout.** The production database has no `drizzle.__drizzle_migrations` table, so `0009` is applied the way `0008` was. A one-off preview build runs an idempotent script (`add column if not exists`, constraint if missing) where `DATABASE_URL` is injected, and that deployment is then removed. Beta first; production after the owner's OK. After rollout, buyer or partner presses Get listing photos until the notice is gone (Zillow allows a few reads per run).
