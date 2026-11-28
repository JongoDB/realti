# Listing autofill: missing photos and price

| | |
| --- | --- |
| **Status** | Draft, 2026-11-28. Waiting for Jon's answers to questions A–D. |
| **Tracking** | [RLT-191](https://linear.app/jongodb/issue/RLT-191). Signal backlog item 3 (the group, 2026-11-14): "Listing photos sometimes do not get pulled in; auto-check and fill missing listing photos in the app." It also covers the missing price, per Jon's Q369a ([RLT-189](https://linear.app/jongodb/issue/RLT-189)). |
| **Builds on** | [Listing gallery § Backfill](listing-gallery.md), [CI hardening § RLT-30 limits and § RLT-32 provenance](ci-hardening.md), [Product vision § Listing data](product-vision.md). |

## What happens today

- **Photos.** A home keeps `homes.listing_photo_urls = null` when its listing page was never read successfully. Causes include a blocked page (captcha or "unusual traffic"), a read refused by the member's limit, or a failed read at save time.
  - Buyer and partner see "N homes are missing listing photos" and a **Get listing photos** button.
  - The button reads up to 12 candidates, one at a time, on the member's own listing-read budget (30 per rolling hour, 100 per rolling day), and fills only the photos.
  - Nothing happens until someone presses it.
- **Price.** A home saved without a readable price shows "Price not entered" on its tile and page, and stays that way until someone uses Edit facts. No later read fills it.
- **Provenance.** With `LISTING_PROVENANCE_ENABLED` off (the default, RLT-32), every saved fact is attributed to the user. A price filled by an automatic read would therefore look as if a person typed it.

## Goal

Without anyone pressing a button, Realti should try again, within the same limits, to fill photos and a price that are missing. It must never overwrite anything the household entered or corrected.

## Questions for Jon

**A. When the automatic read runs.**
- **A1 (recommended): when a buyer or partner opens the home's page.**
  - After the page has rendered, there is one read for that home, at most once per home per 24 hours.
  - It counts against that member's budget, so it's still member-initiated and stays inside the existing 30 per hour and 100 per day.
  - Family and agents never trigger it.
- **A2: also on the homes list.** When a buyer or partner opens the list, read up to 3 candidates after it renders, once per 24 hours per home. Faster coverage, but more reads per visit.
- **A3: a scheduled server job** (daily cron) that reads candidates without anyone visiting.
  - It needs its own server-wide budget instead of a member's.
  - It's the closest to "harvesting" in the product vision's terms, so it should wait for the legal review.
  - Not recommended.

**B. How a filled price is attributed.**
- **B1 (recommended): fill the price only while `LISTING_PROVENANCE_ENABLED` is on.**
  - The value is attributed to the listing with the same verified-read rules as Add home.
  - While the flag is off, photos are filled and the price waits.
- **B2: fill the price regardless.** While the flag is off, an automatically read price would show as entered by a person, which isn't true.

**C. Where "tried in the last 24 hours" is stored.**
- **C1 (recommended): a new nullable column `homes.listing_checked_at timestamptz`.**
  - It's set on every automatic attempt, including blocked ones.
  - That's one additive migration, applied with a reviewed one-off script by the owner (never `db:migrate`).
  - Old code ignores it.
- **C2: no new storage.** Rely on the member's read limit alone. A blocked home would be retried on every page open until the member's limit stops it, using up their budget on pages that keep refusing.

**D. Order with the per-site kill switch.** The product vision lists a kill switch per listing site among the mitigations before the private beta (RLT-82, not built).
- **D1 (recommended): ship autofill as specified now.** It only reads when a member opens a page, inside their limit. Build RLT-82 next.
- **D2: build the RLT-82 kill switch first,** then autofill, so a site that objects can be turned off without a deploy.

## Behavior (A1, B1, C1, D1)

- **Trigger:** a buyer or partner renders `/s/[searchId]/homes/[homeId]` for a home whose source is Zillow, Redfin or Realtor.com, and the home meets one of these:
  - its gallery was never read (`listing_photo_urls is null`);
  - its price is empty, and with B1, the provenance flag is on.

  It also needs `listing_checked_at` to be null or more than 24 hours old.
- **The read:** one `readForMember` read of the saved link, after the response (`after()`), never blocking the page. It counts as one listing-read unit, the same as a manual run.
  - A limit refusal, a blocked page or a mismatched page writes only `listing_checked_at`.
- **Writes:** only into empty fields, in one transaction behind the search fence. This repeats the backfill rule: a fresh read never overwrites.
  - Photos: as § Backfill, the gallery and its cover; `{}` when the page had none.
  - Price: only if it is still null under a row lock, and only from a matched, verified read. With B1, it is attributed to the listing.
  - No other fact, and no provenance change, for any field that already has a value.
- **What the household sees:**
  - No banner or toast, since nothing was asked for.
  - The next view shows the photos or price.
  - The manual **Get listing photos** button stays for people who want to retry now.
- **Logs:** `listing.autofill` with home ID, search ID, outcome code and `found` flags only. No URL, page text or price.

## Decisions

| Decision | Why |
| --- | --- |
| Member-initiated, on that member's existing budget. | It keeps the product vision's limit as the only throttle and avoids a new server-side reader. |
| Fill only empty fields. | Never undo what the household entered or corrected. Same as the backfill today. |
| No user-visible notice for the automatic attempt. | Nothing was requested, and failures are expected: sites block reads. The manual button remains. |

## PR plan (after the answers)

| PR | Scope | First failing test |
| --- | --- | --- |
| **1. Schema (C1)** | Migration adding `homes.listing_checked_at`, plus a reviewed one-off apply script with a dry run. Owner applies it. | `tests/homes/listing-autofill-schema.test.ts`: the column is added once, a second apply is harmless, and the old schema is refused. |
| **2. Autofill** | `lib/homes/listing-autofill.ts`; the home page `after()` trigger; price fill with B1 attribution; log event. | `tests/homes/listing-autofill.test.ts`: "docs/specs/listing-autofill.md › fills only empty photos and price once a day on the member's budget, and never for family or agents". |

Nothing here deploys. Applying the schema needs the owner's OK.
