# Property map: satellite and traffic views

| | |
| --- | --- |
| **Status** | Approved 2026-11-28: Jon chose **A1** (question 370a). |
| **Tracking** | [RLT-190](https://linear.app/jongodb/issue/RLT-190). Signal backlog item 2 (the group, 2026-11-14): "A map on a property with satellite and traffic (aerial) views." |
| **Builds on** | [Property facts](property-facts.md) (the stored Census point, RLT-35), [CI hardening](ci-hardening.md) (CSP), [Data rights](data-rights.md) (what public lookups receive). |

## Problem

On a home's page, the household wants to see the property from above (satellite or aerial) and see the traffic on nearby roads. Today the page has the address and a Copy address button, and nothing that shows the place.

## Constraints that shape the choice

- **Privacy.** The privacy statement says public property lookups receive "the necessary property location, but no household notes or identity" ([data rights](data-rights.md)).
  - An embedded map sends the home's location to the map provider as soon as anyone opens the page.
  - A link sends nothing until a person chooses to open it, and then their own browser goes to the provider.
- **CSP.** The app's policy allows images only from itself and the three listing-photo hosts, and has `frame-src 'none'` ([CI hardening](ci-hardening.md)).
  - An embedded map needs new `img-src`, `connect-src` or `frame-src` origins.
  - A link needs no CSP change.
- **Spend and accounts.** Nobody may create accounts or spend money without the owner.
  - Live traffic data comes only from commercial map providers (for example Google, Mapbox or HERE), each with an account, a key and usage billing.
  - Public-domain aerial imagery exists without a key, for example the USGS National Map imagery service. But it has no traffic, and its terms and limits would need the owner's review before use.
- **No new feeds.** Nothing here may imply live data Realti doesn't have.

## Open question A (answered: A1)

- **A1 (recommended): two links, no key, no cost, no embedded map.**
  - **Links:** on the home page, next to Copy address, add **Satellite view** and **Traffic**. Both open Google Maps in a new tab, centered on the home.
  - **Satellite:** `https://www.google.com/maps/@?api=1&map_action=map&center=LAT%2CLNG&zoom=18&basemap=satellite`
  - **Traffic:** `…&zoom=15&layer=traffic`
  - **Documentation:** Google's [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) documentation says no API key is needed. It lists `basemap=satellite` and `layer=traffic` as valid values, and says every URL needs `api=1`. Checked 2026-11-28.
  - **Privacy and CSP:** no location leaves Realti on page load, and the CSP is unchanged.
- **A2: an embedded aerial map with public-domain imagery, no traffic.**
  - A small map (for example MapLibre or Leaflet, a new dependency to vet) shows USGS aerial tiles around the home.
  - It needs CSP changes, a privacy statement update (the provider receives the location on every page view) and owner review of the imagery service's terms.
  - Traffic would still be a link, as in A1.
- **A3: an embedded commercial map with satellite and live traffic**, for example the Google Maps JavaScript API or Mapbox.
  - It needs an owner account, a restricted key, a billing limit, CSP and privacy updates, and a monthly cost estimate before it starts.
  - Not recommended for the private beta.

The rest of this spec describes **A1**. A2 or A3 would replace the "Behavior" and "PR plan" sections.

## Behavior (A1)

- **Where:** the home page (`/s/[searchId]/homes/[homeId]`), in both the phone and desktop layouts, next to Copy address.
- **Who:** every member role (buyer, partner, family, agent). The links reveal nothing beyond the address the page already shows.
- **Which point:**
  - The links use the home's stored Census point (`geocode_latitude`, `geocode_longitude`) when it is current for the home's address. That is the same point property facts use.
  - Without a current point, there is **one** link, **View on Google Maps**, to the address search: `https://www.google.com/maps/search/?api=1&query=<formatted postal address>`. The search form takes no satellite or traffic layer, so two links would open the same page (Darlene, #107).
  - With neither a point nor an address, there are no links.
- **Link form:** ordinary `<a target="_blank" rel="noopener noreferrer">` links, at least 44 px tall, labelled **Satellite view** and **Traffic**.
  - Each has an accessible description: "Opens Google Maps in a new tab".
  - The iPhone shell already opens other sites in the in-app browser; that behavior is unchanged.
- **Wording:** under the links, the muted line "Google Maps sees only this home's location, not your notes or household." It is true for both link kinds: the URL carries the home's point or its postal address, and nothing else (Darlene, #107). Copy lives in `lib/copy/detail.ts`.
- **No outside calls:** no server request, no new fact row, no CSP change, no new dependency, and no native API change. The native Home detail screen can add the same links later from the existing detail API's address and point fields.

## Decisions

| Decision | Why |
| --- | --- |
| Links, not an embedded map, for the private beta. | No location leaves Realti on page load, there's nothing to bill, and the CSP stays closed. |
| Google Maps URLs. | Documented, keyless, and the only common option that offers both satellite and live traffic layers in one link format. |
| The stored Census point first, then the address. | It's the same point the property facts use, so the views match the facts. The address fallback still works for homes without a resolved point. |
| No "aerial" image on the page. | An image would be an embed (A2/A3) with the same privacy and CSP cost. |

## PR plan (A1)

| PR | Scope | First failing test |
| --- | --- | --- |
| **1. Satellite and traffic links** | A pure `mapLinks({ point, address })` in `lib/homes/map-links.ts` builds the two URLs, with `%2C`-encoded coordinates rounded to 6 decimals and a fallback to the address search. Home page phone and desktop links, copy, tests. | `tests/homes/map-links.test.ts`, "docs/specs/property-map.md › uses the stored point with satellite and traffic layers and falls back to the address". `tests/ui/home-map-links.spec.ts`: the links are visible and keyboard-reachable at 390 and 1280 px, with `target=_blank` and `rel=noopener noreferrer`, no request to google.com on page load, and axe passes. |

No schema change, no migration, nothing deployed.
