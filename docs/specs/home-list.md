# Home list

| | |
| --- | --- |
| **Status** | Approved for implementation |
| **Spec path** | `docs/specs/home-list.md` |
| **Supersedes** | Who may add a home in `docs/specs/family-role.md` and `docs/specs/shared-search.md`. Single-home confirm-by-save stays. A pasted list of links is the exception below. |
| **Still wins elsewhere** | `docs/specs/decision-room.md` wins on fetch rules, the sentence that the initial add-home HTML does not contain Import, Loading, or Fetching, and reading one listing. Remove home, edit, photos, household notes, and offers do not widen. |

## Problem

The homes list cannot be searched or grouped. A card does not say who added the home or when. Only a buyer or a partner can add a home. Adding a favorites page means opening every home. The same house can be saved twice when the links differ.

## Observable behavior

### Who can add

Buyer, partner, family, and realtor can open `/s/<searchId>/homes/new`, call `previewListingAction`, and call `saveHome`. A stranger gets `not_found`. No session gets `unauthenticated`.

`updateHome`, `deleteHome`, photo upload, photo delete, household notes, the brief, and invites stay as they are. Family and realtor do not see Remove home. Family and realtor do not see Edit. The family guide and the realtor guide start with Add home. Neither guide says Remove home. The family guide has no Offers step. Guide text does not contain Import.

The Add home link is on the homes list for every member.

### Audit

Each card and the home page show `Added by {name} · {date time}`. A removed member shows `Added by {name}, former member · {date time}`. The name is the trimmed display name, otherwise the email. The clock is America/New_York, month short, day numeric, year numeric, hour numeric, minute 2-digit. `createdAt` is the stored insert time. `attribution` stays null. No migration.

### Find

The homes list has one search box, labeled `Search homes`. The list changes as the text changes. There is no submit button, and the search does not wait for Enter. The other controls sit in a Filters disclosure that starts closed. Each control is a box. Changing a box changes the list immediately. A filter that is not the default also shows as a box that clears that filter. This is not a second add-home form.

Empty values and the defaults below do not count as an active filter. An active filter that matches nothing says `No homes match.` An empty search with no active filter still says the existing empty-list sentence. The same query names still work on a shared link. The first render matches that link.

| Control | Query | Behavior |
| --- | --- | --- |
| Search homes | `q` | Case-insensitive substring of address, city, state, ZIP, the status phrase, the property phrase, the site name, and the added-by name. Trimmed. Longer than 200 characters is `validation`. |
| Group | `group` | `pile` (default), `added`, `city`, `status`, `type`, `site`. Anything else is `validation`. |
| Added by | `addedBy` | `any` (default) or a member id. A bad id is `validation`. The menu lists everyone who added a home in this search, including people hidden by the current filter. |
| Status | `status` | Existing values, including `any` and `not_entered`. |
| Type | `propertyType` | `any`, `not_entered`, or a stored property type. |
| Site | `site` | `any`, `zillow`, `redfin`, `realtor`, `other`. |
| Beds at least | `minBeds` | Existing rule. |
| Baths at least | `minBaths` | A home with no baths does not match. |
| Price at most | `maxPrice` | Dollars. Converted to cents. When set, it wins over `maxPriceCents`. |
| Vote | `myVote` | Existing values. |
| Match | `match` | Existing values. |
| Added from / through | `addedFrom`, `addedThrough` | `YYYY-MM-DD`, inclusive, compared to the America/New_York calendar date of `createdAt`. A bad date is `validation`. |

`?match`, `?myVote`, `?status`, `?minBeds`, and `?maxPriceCents` still filter. The default group is the brief piles Worth a look, Check these, and Ruled out. Another group lists every matching home once, in the existing newest-first order, under the first group that home belongs to. Titles: the member's name; the city or `City not entered`; the status phrase or `Status not entered`; the property phrase or `Type not entered`; Zillow, Redfin, Realtor.com, or the display host.

### Each home on the list

Every home on the homes list is a disclosure. It starts closed. The first HTML does not contain `<details open`. The summary is the first child and contains no link or button. It shows the full postal address (street, city, state, and ZIP when they are stored), the price or `Price not entered`, and the added-by line. The summary is at least 44px tall and keeps a visible disclosure marker.

The body shows the same parameters the list can filter:

| Fact | When it is stored | When it is empty |
| --- | --- | --- |
| Status | `Status` plus the status phrase | `Status not entered` |
| Type | `Type` plus the property phrase | `Type not entered` |
| Site | `Site` plus Zillow, Redfin, Realtor.com, or the display host | — |
| City | `City` plus the city | `City not entered` |
| State | `State` plus the state | `State not entered` |
| ZIP | `ZIP` plus the ZIP | `ZIP not entered` |
| Beds | `Beds` plus the number | `Beds not entered` |
| Baths | `Baths` plus the number | `Baths not entered` |
| Living area | `Sqft` plus the number | `Sqft not entered` |
| Lot | the existing acres line | `Lot not entered` |
| Vote | the existing vote line | `You haven't voted` |
| Match | `Match` plus Pass, Fail, Unknown, or Not scored | — |

The body also keeps the price, the tally, the brief pile, the fit line, the misses, the cover, `Open home`, and `View on` the site. Several homes can be open at once. `Expand homes` opens every home. `Collapse homes` closes every home. Those two controls are absent when the list is empty. The find form stays open. Group headings do not collapse.

### One home

One pasted link still waits for Add home. Nothing from that read is stored until that button. The duplicate sentence stays exact: `This link is already saved. The facts on this form were not written.`

### A list of links

The add-home page has a second form, not nested in the first. The label is `Paste listing links`. The field name is `links`. The helper is `One listing link on each line. A page of links from Zillow, Redfin, or Realtor.com is read once. Homes already saved are skipped.` The button is `Add these homes`. The empty field says `Paste a listing link on each line.` The initial HTML still does not contain Import, Loading, or Fetching.

The paste is a list of `https://` URLs. Trailing `)`, `,`, `.`, and `;` are removed. URLs are deduped by canonical URL. Zero URLs is `validation`. More than 40 unique URLs is `validation`. A non-URL line counts as skipped when at least one URL is present.

If the paste is exactly one `https` URL on Zillow, Redfin, or Realtor.com, and that URL has no listing id and no street-and-city address, it is a page of links. Realti fetches that one page with the existing listing fetch. It does not log in, store a cookie, use a proxy, solve a challenge, add a user agent, or retry a 429. If the page is refused, the URL is not saved as a home and the result includes `The listing site did not return the page.` If the page returns, same-site `https` links that have a listing id or a street-and-city address are taken, at most 40, in page order. Further pages are not followed. If the paste has more than one URL, none of them is treated as a page of links.

`readListing` runs for at most 3 listing-host homes in one submit. Each of those follows the existing fetch rules. Further listing-host rows store address, city, state, and ZIP from the URL path and do not fetch. Other hosts are saved as links with no listing read.

Homes already saved are skipped. That is the same link or the same postal home. The submit then redirects to `/s/<searchId>?list=` plus one sentence: how many were added, how many were already saved, how many came from the link, the unread sentence when a listing page was not returned, and how many were skipped. The page shows that sentence as text.

If the first new home hits the 200-home cap, the result is `home_cap`. If some homes were added or already saved and a later one hits the cap, stop and report the counts so far.

### The same home twice

Inside the save transaction, after the existing link check and before the cap check:

- Same source and listing id, or the same canonical URL, stays `duplicate_home` with `homeId` and no other fields.
- A street number, street name, and city that match an existing home in the search are the same result. Street suffixes and case do not matter. A unit does not split them. Directionals stay on the street.
- When both ZIPs are present and the first five digits differ, it is not a duplicate. When either ZIP is missing, it is still a duplicate.
- Different street numbers are not duplicates.
- No parsed address means only the link check applies.
- The existing row is not patched.

## Back to the list

Added 2026-11-28 for [RLT-192](https://linear.app/jongodb/issue/RLT-192). Kaja, in the group: "after opening houses, the back button jumps all the way to the top of the page. Keep scroll position."

- **Opened from the list in this tab:** a plain tap or click on the home page's ← Back to homes goes back in history. The list comes back at the same scroll position, with the same sort and filters in its URL. Browser and system Back already did this, and still do.
- **Anything else** (a shared link, a new tab, a reload, or another page visited after the home): the arrow is a plain link to the list URL last opened in this tab, sort and filters included, or `/s/<searchId>` when there is none. It never goes back to a page outside the list.
- **Still a link:** it has a real `href`, so it works before JavaScript loads, and a middle-click or ⌘-click opens the list in a new tab.
- **Storage:** `sessionStorage` in this tab only, holding the search ID, the home ID and the list's path. No household data, and nothing is sent to the server.
- **Out of scope:** the iPhone app (it has its own native Back) and desktop (the home page has no arrow there).
- **Test:** `tests/ui/back-to-homes.spec.ts`.

## Decisions

1. No new columns. `savedByUserId` and `createdAt` are the audit.
2. The list form saves without a second confirm because the member asked not to open each favorite. One link still confirms with Add home.
3. A favorites page is read once, in public, with the existing fetcher. Realti does not open a signed-in favorites page.
4. At most 40 links and 3 listing reads per submit, so one request stays inside the function time limit.
5. Address identity uses the same duplicate result and the same sentence as a repeated link.
6. Search and the filter boxes apply on the page as they change. A shared link uses the same query names, and the first render matches that link.

## PR plan

1. **feat: find, audit, and add a list of homes** — this spec. `postalIdentity` and `samePostalHome`. `saveHome` accepts every member and rejects the same postal home. `importHomes` pastes up to 40 links and reads at most 3. The homes list filters and groups. Cards and the home show who added it and when. Tests in `tests/homes/home-list.test.ts` name this spec.
2. **feat: show each home's facts in a disclosure** — each home starts closed. The summary is the address, the price, and who added it. The body shows status, type, site, city, state, ZIP, beds, baths, size, lot, vote, and match. Expand homes and Collapse homes toggle every home.
3. **feat: live search and filter boxes** — one Search homes box filters as the member types. The other controls are boxes inside a closed Filters disclosure and apply as they change. There is no Show homes button.
