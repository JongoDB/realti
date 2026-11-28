# Buyer brief and listing fill

| | |
| --- | --- |
| **Status** | Approved in chat on 2026-10-11 |
| **Spec path** | `docs/specs/buyer-brief.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` |
| **Supersedes** | The criteria query-builder screen, the list chip wall, and the sentence that Realti never opens a listing page |
| **Superseded in part by** | `docs/specs/decision-room.md`. Where that spec and this one disagree, the decision-room spec wins. |

## Problem

The household cannot enter the rules they actually buy with. Criteria is a polarity / field / operator form. Lot size is square feet. Price filters are cents. HVAC, foundation, garage stalls, neighbors, HOA presence, subdivision, city limits, carpet, and road type do not exist. A pasted Zillow link stores the URL and leaves every fact blank. The home list leads with eighteen filter chips. The home title is "Facts you entered."

## Observable behavior

### Brief

`/s/<searchId>/criteria` is the brief. The nav label is Brief. The route stays `/criteria`.

A buyer sees two groups, Required and Bonus, filled with the starter below when nothing is saved. The page says "These rules score every home. Save brief after you change them." Save brief writes a replacement. A partner, a realtor, or a family member sees those same rules and cannot save. With no saved brief they see the starter, and the page says "These rules score every home."

Legacy criterion rows no longer appear: RLT-33 retired the Older rules list, `createCriterion` and every criteria read ([CI hardening § RLT-33](ci-hardening.md)). The `criteria` table stays until its guarded drop. The query-builder controls (Polarity, Field, Operator, Value, Min, Max, Values, Add) are gone.

Starter. A blank row is off:

| Rule | Starter |
| --- | --- |
| Home type | Single family, Condo, Townhouse, Multi-family, Land, and Other. Manufactured is unchecked. Clear every type for any type. |
| City | off. Matches the city on the home. Case does not matter. `Grove City` does not match `Grove`. |
| State | off. Matches the two-letter state on the home. |
| ZIP | off. Matches the ZIP on the home. A ZIP+4 matches its first five digits. |
| Lot | at least 1 acre. At most starts empty and compares lot square feet. |
| Living area | at least 1,700 sqft. At most starts empty and compares living area. |
| Beds | at least 3. At most starts empty and compares the bedroom count. |
| Baths | at least 2. At most starts empty and compares the bathroom count. |
| Garage | at least 2 stalls. At most starts empty. The count is the garage stalls on the home, then parking spaces, then 0 when the home says there is no garage. 0 at most means no stalls. |
| Parking spaces | off. At least and at most compare the parking-spaces number. Garage stalls do not fill it. 0 at most means no parking spaces. |
| Stories | off. At least and at most compare the stories number the buyer typed on the home. A missing number stays unknown. Realti does not read stories from the listing page. |
| Price | at most $600,000. At least starts empty. |
| Price per sqft | off. At least and at most compare the price divided by living area. A missing price or living area stays unknown. |
| Year built | off. At least and at most compare the year on the home. |
| Days on market | off. At least and at most compare the days on market on the home. |
| HOA | off. At most compares the monthly fee. 0 means no monthly fee. A fee that was never entered stays unknown. |
| Annual tax | off. At most compares the annual tax on the home. |

An empty number turns that rule off. Home type and listing status are allow-lists: check the ones you will consider, and clear every box to turn that rule off. City, state, and ZIP start empty. Separate cities with commas. Separate states and ZIP codes with commas or spaces. A home has to match one city you list, one state you list, and one ZIP you list. Each empty list is off. A home whose type, status, city, state, ZIP, stories, year, days on market, HOA fee, or tax is still blank stays unknown for that rule. A stored brief that still has `excludeManufactured: true` and no type list is read as every type except manufactured.

The brief does not offer neighbors, road noise, carpet, subdivision, city limits, heat, or foundation. Those are not a number or a choice on the listing. A stored brief that still has one of those older flags set keeps scoring it. The form does not show them, and the starter leaves them off. Bonus flags stay in stored briefs the same way and do not fail a home.

### Scoring

The brief on screen scores every home. Until Save brief, that brief is the starter. After Save brief, the saved brief replaces it.

- A required rule with a missing fact is unknown.
- A required fail puts the home in Ruled out. Each failing required rule is shown in red.
- No required fail, and at least one required unknown, puts the home in Check these.
- Every required rule known and passing puts the home in Worth a look.
- Bonus hits are `N of M extras`. They never change the pile.
- HOA: presence `none` passes. Presence `yes` fails. If presence is empty, a monthly fee of 0 passes and a fee above 0 fails. Both empty is unknown.
- Lot: pass when `lot_sqft >= minAcres * 43560`.
- One acre is 43,560 square feet.

The list groups Worth a look, then Check these, then Ruled out. Ruled out stays open. Every home stays in the document. The chip wall, Min beds field, and Max price cents field are gone. `?match`, `?myVote`, `?status`, `?minBeds`, and `?maxPriceCents` still filter on the server. The find form and the other groups are in `docs/specs/home-list.md`. The list does not use the legacy match lines ("No criteria set", "Meets criteria", "Missing facts", the first failing criterion).

### Paste a link

On the add-home page, a member can press Read this listing before saving. Realti fetches that one https URL when the host is zillow.com, redfin.com, or realtor.com (including subdomains). Any other host is saved as a link with no fetch.

The fetch allows no credentials, no cookies, and no redirect off those hosts. It stops at 8 seconds and 1.5 MB. It asks as Realti. It makes one request. If the site answers 403, 202, 429, or a block page, it does not try again (the browser User-Agent retry was removed by `docs/specs/ui-overhaul.md` on 2026-10-13). It does not solve a challenge, store a portal cookie, or use a proxy. A same-site redirect is followed. `docs/specs/decision-room.md` says when a share link that is only a listing id is read from that final URL, when a refused page still fills the address from the link, and when a different home on the page fills nothing.

From the HTML, Realti reads the matching JSON-LD listing, including the Offer on that listing, and the same-home record embedded in the page. It proposes address, price, beds, baths, living area, lot, year, property type, status, HOA, annual tax, days on market, and the trait facts. Description matches are marked Check. The buyer edits the form and saves. Saved facts are the buyer's confirmed facts.

The initial add-home HTML does not contain the words Import, Loading, or Fetching.

### Home

The list card shows price, address, beds, baths, living area, acres when the lot is known, the fit line, and a visible sibling link to the listing host that opens in a new tab. The card title links to the home in Realti. The card lead does not include stories. When the buyer has entered stories, the home page shows `Stories N`.

The home page titles the address when one is saved. "View on {site}" sits with the price, underlined, `target="_blank"`, `rel="noopener noreferrer"`. The brief result list uses Passes, Rules it out, and Still unknown. A required fail is red.

## Decisions

1. The brief is one jsonb document on `searches.brief`. Trait facts are one jsonb object on `homes.trait_facts`. Legacy columns stay.
2. Fetch only the three listing hosts, only the URL the member pasted. No login, no stored portal cookie, no crawler, no bypass when the site refuses.
3. Confirm-by-save. Nothing extracted is stored until Add home. A pasted list of links is the exception in `docs/specs/home-list.md`: that form saves without a second confirm. The homes list and the confirm button both say Add home. Editing an existing home still says Save home. On a home, the buyer and a partner see a red Remove home button at the bottom, and the same control in the right-click and press-and-hold menu. That returns to the homes list. A home with a sent, acknowledged, or withdrawn request stays, and the bottom of the page says so. Family and the realtor do not see Remove home.
4. The static How to use Realti disclosure is gone. Inside a search, a role guide steps through the screens. Sign-in and check-email do not show it.
4. Bonus never fails a home. Unknown required facts stay visible in Check these.
5. The starter is this household's list. Every threshold is editable. Empty means the rule is off.

## PR plan

1. **feat: score a buyer brief** — `lib/brief`, `searches.brief`, `homes.trait_facts`, migration. No UI dependency.
2. **feat: fill facts from one pasted listing** — `lib/listings/extract.ts`, `lib/listings/fetch-listing.ts`. Depends on PR 1 traits.
3. **feat: brief screen, piles, and confirm-by-save** — criteria page, list groups, add-home reader, detail fit line. Depends on PR 1 and PR 2.
