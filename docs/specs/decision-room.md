# Decision room

| | |
| --- | --- |
| **Status** | Approved in chat on 2026-10-11, then corrected the same day: the brief on screen scores every home. The same day, the brief is edited with steppers. On 2026-10-12 the manufactured toggle became a home-type allow-list, and listing status and a minimum price were added. The same day, Read this listing reads the enclosing listing and the same-home record, and a refused page still fills the address from the link. The same day, a Zillow share link that is only a listing id is read from the address URL the site redirects to. |
| **Spec path** | `docs/specs/decision-room.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/buyer-brief.md`, `docs/specs/family-role.md` |
| **Supersedes** | The buyer-brief sentences this file names. Where they disagree, this spec wins. |

## Problem

Realti is the household's decision room. The listing sites keep the photos. The saved home and the household's decision are hard to see: the list leads with a score that is not saved, a blocked read and a mismatched read look the same as a filled home, and the home page puts facts above the vote.

## Observable behavior

### Read this listing

Save home still fetches one https URL only when the host is zillow.com, redfin.com, or realtor.com, including subdomains. No credentials, no cookies, no redirect off those hosts. The caps stay 8 seconds for the whole read, redirects included, and 1.5 MB. Any other host is saved as a link with no fetch. The buyer confirms before save. The initial add-home HTML does not contain Import, Loading, or Fetching.

Realti sends one request, which identifies itself as `Realti/1.0 (listing read; +https://realti.jondevs.com)` and sends no cookie. A same-site redirect is followed with that same agent. If the response is 403, 202, 429, or a block page, the read ends there. There is no browser User-Agent retry (superseded by `docs/specs/ui-overhaul.md` on 2026-10-13). Realti does not solve a challenge page, store a portal cookie, or send the request through a proxy.

Fill facts only when the address parsed from the page matches the address in the URL.

- The street number and the street name in the URL path must match the street on the page. The city in the path must match too.
- Case, punctuation, and these street suffixes do not matter: St/Street, Rd/Road, Ave/Avenue, Dr/Drive, Ln/Lane, Ct/Court, Blvd/Boulevard, Pl/Place, Ter/Terrace, Cir/Circle, Trl/Trail, Way, Pkwy/Parkway, Hwy/Highway, Xing/Crossing, Aly/Alley, Plz/Plaza, Rte/Route, Tpke/Turnpike, Fwy/Freeway, and Expy/Expressway.
- Loop, Run, Path, Pike, Row, Pt/Point, Vw/View, Cv/Cove, and Sq/Square end the street when no later token is one of the suffixes above. Oak Point Dr stays Oak Point. Deer Run Dr stays Deer Run. Deer Run before a city is Run.
- Directionals stay with the street: N, S, E, W, NE, NW, SE, SW, and the full words. A unit on the page (Apt, Unit, Suite, and the like) does not fail a match.
- ZIP and state are not extra gates. When the path includes them, they fill with the address.
- A link with no street in the path does not fill an address from that path. A link with a street and no city does not fill an address from that path.
- A share link that is only a listing id, such as `/homedetails/2064094539_zpid/`, has no street. Realti follows the site's redirect, still on that same site. The final URL is matched the same way as a pasted listing URL. When the final page is refused and that final path has a street and a city, the address, city, state, and ZIP come from the final path, with the same notice. A pasted URL that already has a street and a city stays matched to the pasted address. A redirect does not replace that address.
- The matching home is the JSON-LD residence whose street and city match the URL. Its price may sit on the enclosing listing's Offer. Realti reads that one listing. A second home in the same list is not read. A recommended listing is a different record.
- The page may also embed one property record for that same home (the Zillow property cache, the Redfin address section, or a Realtor.com property record). Realti fills only facts still empty, and only from an object whose own street and city match. A nearby home, a recommended home, or a Zestimate is not the price.
- Those facts are address, city, state, ZIP, price, beds, baths, living area, lot, year, property type, status, monthly HOA, annual tax, days on market, and garage. Stories stay what the buyer types. Days on Zillow is not days on market.
- A match can still mark a fact Check when that fact comes from the matching record's description.
- When the site does not return the page (a block page, a 403, 202, 429, or other non-200, a timeout, or a network error, with no second request) and the path has a street and a city, the address, city, state, and ZIP from the path fill the form. The notice is "The listing site did not return the page. The address is from the link." Price and the other facts stay empty.
- A page that returns a different home fills nothing and shows "The listing site did not return the page."

Zillow paths look like `/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid`, `/homedetails/2064094539_zpid/` (the share link that redirects to the address path), and `/homes/220-Ketner-Farm-Rd-China-Grove-NC-28023_rb`. Redfin paths look like `/OH/Columbus/3548-Hines-Rd-43230/home/79705266` (the city is its own segment; the street slug ends with the ZIP). Realtor.com paths look like `/realestateandhomes-detail/984-Sunbury-Rd_Columbus_OH_43219_M30821-45699`, including a rentals detail path with that same last segment.

### Save home

Open fields, in order: address, city, state, ZIP, price, beds, baths, living area, stories, status, and your summary. Stories is a whole number from 1 to 50 that the buyer types. Realti does not read it from the listing page. Empty means the home has no stories number. Heat, foundation, garage, neighbors, HOA, subdivision, city limits, carpet, road, and the other trait rules sit in a closed "More facts" section. The buyer confirms a new home by pressing Add home. Editing an existing home still says Save home.

### Brief

The brief on screen is authoritative. The starter stays in the form: price at least empty, price at most $600,000, 3 beds, 2 baths, 1,700 sqft, 1 acre, 2 garage stalls. Beds, baths, living area, and lot also have an at-most field, and those start empty. Price per sqft at least and at most start empty. Price per sqft is the home's price divided by its living area. A missing price or living area stays unknown. Parking spaces start empty. Parking compares the parking-spaces number and does not use garage stalls. Garage stalls at most and parking spaces at most start empty. 0 on either maximum means none. Garage at most uses the same stall count as garage at least. Stories at least and stories at most start empty. Stories compares the number of floors the buyer entered on the home. A missing number stays unknown. Realti does not read stories from the listing page. Home type starts as every type except Manufactured. Listing status starts clear, which means any status. City, state, and ZIP start empty, which means anywhere. City matches the city on the home and ignores case. State matches the two-letter state. ZIP matches the ZIP, and a ZIP+4 matches its first five digits. A missing city, state, or ZIP stays unknown. Year built, days on market, HOA, and annual tax start empty, which means those rules are off. The older opinion rules (neighbors, road, carpet, and the rest) stay off. Those values score every home before Save brief. The form says "These rules score every home. Save brief after you change them." An empty number turns that rule off. Clear every home type, or every listing status, to turn that rule off. That change scores after Save brief. A saved brief replaces the starter. The stored brief stays null until Save brief. A partner, a realtor, or a family member sees the same rules read-only. With nothing saved, they see the starter, and the page says "These rules score every home."

The buyer edits each number with a stepper: minus, the value, plus. An empty value shows Any. The first plus on a year field sets 2000. The first plus on a price per sqft field sets 200. The first plus on stories sets 1. The first plus on HOA sets 0, which means no monthly fee. Home type and listing status are checkboxes, one box per choice, with the box itself visible. Field groups are Size and price, Home type, Listing status, Place, then From the listing. A selected row keeps the checkbox and a spruce edge. The checkbox is the state cue along with the color.

The list uses Worth a look, then Check these, then Ruled out. Ruled out stays open. A required fail is a known miss. Each known miss is red text on the card and on the home. An unknown fact stays "Still unknown" and is not red. A pass reads "Passes".

### List

A home with no uploaded photo shows no empty photo box. The card order is: address as the title, price under it, then beds, baths, living area, and acres when known, on one line. Then "View on Zillow", "View on Redfin", or "View on Realtor.com". Then your vote and the tally. Then the pile. Then each known miss, in red.

The listing link is underlined, spruce, and at least 44px tall. It sits outside the card link and opens that site in a new tab. The address is underlined so the home in Realti is a link too. A ruled card has a red bar along its left edge. The card shows no legacy criterion summary.

The tally is "Yes 0 · Maybe 0 · No 0". Your line is "You: Yes", "Maybe", "No", or "You haven't voted". There is no "N hasn't voted" suffix.

### Home

The home uses the same order as the card, then the decision block, then the fact list. The decision block is the vote, the tally, the pile, each known miss in red, the household note, the comment, and Save offer. A required fail reads "Rules it out" in red. An unknown required rule reads "Still unknown". A pass reads "Passes". Facts follow. Status and type use these words: For sale, Pending, Contingent, Sold, Off market, Not sure, and Single family. `active` displays as "For sale". The bottom bar does not cover the last row. Padding clears it. The bar stays.

Votes, notes, invites, and offer requests stay as they are. The static how-to is replaced by the in-search guide. Confirm-by-save stays. Realti does not rehost listing photos.

## Decisions

1. This spec wins over `docs/specs/buyer-brief.md` where they disagree. The disagreements are the brief scoring before Save brief (the starter on screen is authoritative, and known misses are red), Ruled out staying open, legacy criterion rows as the list score (the brief is the list score), first JSON-LD node (only the home whose street and city match the URL, including that home's enclosing Offer and the same-home embedded record), a refused page (the address can still come from the link), and "Open listing" (the link says "View on {site}" and is visibly a link).
2. Display words for status and property type change in `lib/criteria/format.ts`. Criterion sentences use those same words.
3. One search stays one search. This spec does not send an invite, send an offer, or press Save brief.
4. There is no second request with a different User-Agent (superseded by `docs/specs/ui-overhaul.md` on 2026-10-13). The read is not a challenge solver, a cookie jar, or a proxy.

## PR plan

1. **feat: match a listing to its URL** — address parse, extract only the matching record, blocked message on a miss. No UI dependency.
2. **feat: decision-room layout** — save-home fields, list card, home order, brief sentence, display words, nav padding. Depends on PR 1.
