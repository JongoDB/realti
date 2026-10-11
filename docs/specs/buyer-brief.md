# Buyer brief and listing fill

| | |
| --- | --- |
| **Status** | Approved in chat on 2026-10-11 |
| **Spec path** | `docs/specs/buyer-brief.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` |
| **Supersedes** | The criteria query-builder screen, the list chip wall, and the sentence that Realti never opens a listing page |

## Problem

The household cannot enter the rules they actually buy with. Criteria is a polarity / field / operator form. Lot size is square feet. Price filters are cents. HVAC, foundation, garage stalls, neighbors, HOA presence, subdivision, city limits, carpet, and road type do not exist. A pasted Zillow link stores the URL and leaves every fact blank. The home list leads with eighteen filter chips. The home title is "Facts you entered."

## Observable behavior

### Brief

`/s/<searchId>/criteria` is the brief. The nav label is Brief. The route stays `/criteria`.

A buyer sees two groups, Required and Bonus, filled with the starter below when nothing is saved. The page says the brief is not saved yet. Save brief writes it. A partner or realtor sees the saved rules and cannot save. With no saved brief they see "No brief saved yet."

Legacy criterion rows, if any, still list under the form with their pass, fail, and unknown counts. The query-builder controls (Polarity, Field, Operator, Value, Min, Max, Values, Add) are gone. `createCriterion` remains for rows already stored.

Starter, all required rules on:

| Rule | Starter |
| --- | --- |
| Not a manufactured home | on |
| Lot | at least 1 acre |
| Living area | at least 1,700 sqft |
| Beds | at least 3 |
| Baths | at least 2 |
| Heat and cool | forced air |
| Foundation | crawl space or basement |
| Garage | at least 2 stalls |
| Neighbors | none or minimal |
| HOA | none |
| Subdivision | no |
| City | outside city limits |
| Carpet | none or minimal |
| Road | quiet. A moderate or highway road fails |
| Price | at most $600,000 |
| Bonus | outbuilding, fenced yard, finished basement, appliances included |

An empty number turns that rule off. An unchecked required checkbox turns that rule off. Bonus checkboxes do not fail a home.

### Scoring

A saved brief scores every home.

- A required rule with a missing fact is unknown.
- A required fail puts the home in Ruled out. The first failing rule is the reason.
- No required fail, and at least one required unknown, puts the home in Check these.
- Every required rule known and passing puts the home in Worth a look.
- Bonus hits are `N of M extras`. They never change the pile.
- HOA: presence `none` passes. Presence `yes` fails. If presence is empty, a monthly fee of 0 passes and a fee above 0 fails. Both empty is unknown.
- Lot: pass when `lot_sqft >= minAcres * 43560`.
- One acre is 43,560 square feet.

The list groups Worth a look, then Check these, then Ruled out inside a closed disclosure. Every home stays in the document. The chip wall, Min beds field, and Max price cents field are gone. `?match`, `?myVote`, `?status`, `?minBeds`, and `?maxPriceCents` still filter on the server.

With no saved brief, each card keeps the legacy match line ("No criteria set", "Meets criteria", "Missing facts", the first failing criterion).

### Paste a link

On Save home, the buyer can press Read this listing before saving. Realti fetches that one https URL when the host is zillow.com, redfin.com, or realtor.com (including subdomains). Any other host is saved as a link with no fetch.

The fetch allows no credentials, no cookies, and no redirect off those hosts. It stops at 8 seconds and 1.5 MB. A non-200, a block page, or a network error leaves the link usable and shows "The listing site did not return the page."

From the HTML, Realti reads JSON-LD (`RealEstateListing`, `SingleFamilyResidence`, `Offer`, `PostalAddress`, `floorSize`) and the description. It proposes address, price, beds, baths, living area, lot, year, property type, HOA, and the trait facts. Description matches are marked Check. The buyer edits the form and saves. Saved facts are the buyer's confirmed facts.

The initial add-home HTML does not contain the words Import, Loading, or Fetching.

### Home

The list card shows price, address, beds, baths, living area, acres when the lot is known, the fit line, and a sibling link to the listing host that opens in a new tab. The card title links to the home in Realti.

The home page titles the address when one is saved. Open listing sits with the price, `target="_blank"`, `rel="noopener noreferrer"`. The brief result list, when a brief is saved, uses Passes, Rules it out, and Still unknown.

## Decisions

1. The brief is one jsonb document on `searches.brief`. Trait facts are one jsonb object on `homes.trait_facts`. Legacy columns stay.
2. Fetch only the three listing hosts, only the URL the member pasted. No login, no stored portal cookie, no crawler, no bypass when the site refuses.
3. Confirm-by-save. Nothing extracted is stored until Save home.
4. Bonus never fails a home. Unknown required facts stay visible in Check these.
5. The starter is this household's list. Every threshold is editable. Empty means the rule is off.

## PR plan

1. **feat: score a buyer brief** — `lib/brief`, `searches.brief`, `homes.trait_facts`, migration. No UI dependency.
2. **feat: fill facts from one pasted listing** — `lib/listings/extract.ts`, `lib/listings/fetch-listing.ts`. Depends on PR 1 traits.
3. **feat: brief screen, piles, and confirm-by-save** — criteria page, list groups, add-home reader, detail fit line. Depends on PR 1 and PR 2.
