# Realti UI facelift

| | |
| --- | --- |
| **Status** | Guide pass implemented locally |
| **Spec path** | `docs/specs/ui-facelift.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` |

Presentation only. Routes, server actions, required copy in `lib/copy.ts`, `formatCriterion` strings, the `maxPriceCents` query (integer cents), and the offer price input (plain digits or commas) stay as they are.

## Problem

The hosted app renders Tailwind's reset with almost no control styles. Inputs, selects, and textareas are about 24px tall and transparent. Checkboxes are about 13px. Buttons are full-width transparent text. Prices print as raw dollar integers (`425000`) while criteria already use `$450,000`. Criteria, property, and status menus show storage keys (`hoa_monthly`, `eq`, `single_family`). A member row prints the email twice when the name falls back to the email. "Check your email" is only a heading. An empty Offers page is only the heading. The vote bar sits on top of the bottom nav.

## Decisions

- Subject: a household comparing houses with a realtor, on a phone. The memorable element is the price.
- Type: Atkinson Hyperlegible for body text, Fraunces for the search title and prices. Both are self-hosted through `next/font`. No runtime Google Fonts request.
- Palette: ground `#eef0f4`, ink `#1c2430`, spruce `#146c4e` as the price and action accent, line `#d5dbe6`, card `#ffffff`, floor `#e7ebf2`, muted `#5c6778`, fail `#8d3d36`, focus `#146c4e`. The page is light. Spruce is not the ground.
- Controls: 16px text, at least 44px tall, a visible border, and a spruce `:focus-visible` outline. Checkboxes use `accent-color`. A label that contains a checkbox is a 44px row. Default buttons are bordered and only as wide as their label. `primary` fills spruce and stretches. `danger` is an outline in the fail color, used for delete, remove, revoke, and withdraw.
- Column stays `max-w-[40rem]`. Bottom nav labels are Homes, Offers, Brief, Members. The current item uses `aria-current="page"`. Filter chips keep `aria-current="true"`. The chip wall stays off the homes list.
- Displayed money uses `formatMoney` in `lib/money.ts`: en-US USD, whole dollars omit cents. Home list, home detail, offer read view, and the offers list use it. The offer price input and the cents filter param do not.
- Criteria menus show `fieldPhrase` and `operatorPhrase`. Option values stay the keys. Operator words: eq "is", gte "at least", lte "at most", between "between", in "is one of", not_in "is not". Property and status menus use the same words as `formatCriterion`.
- A member email is printed a second time only when the display name differs from it.
- Check-email keeps the heading "Check your email" and adds a sentence plus a link back to the form. The empty offers page keeps the heading "Offers" and adds one sentence pointing at a home.
- The vote bar sticks above the nav, on its own surface, and does not share the nav's box.

## Craft pass

Phone-first household tool. The page ground is a cool light field (`#eef0f4`), full-bleed behind the `40rem` column. It is not green and not cream. White cards sit on a hairline and a short shadow. The price is the one loud element: spruce Fraunces on the white card. The word "Price" stays in the page for screen readers and is visually hidden. Beds, baths, living area, and lot stay one phrase each (`Beds N`, `Baths N`, `Sqft N`, and the acre phrase) in a hairline spec strip under the price. They are not separate floor tiles.

The fit count is the second signal. A home card that shows `N of N` also draws a meter beside that ratio. The count text stays in the page for reading and for tests. The meter is `aria-hidden`. A label that is not exactly `N of N`, including `N of N extras`, stays text only.

Cards and brief sheets use a 1rem radius. A ruled-out home keeps the fail inset. Brief fieldsets stay fieldsets. Their legends are full-width headers with a hairline under the title. Stepper names, steps, and sentences do not change. Each stepper is a circular decrease, a Fraunces value, and a circular increase. Choice rows stay native checkboxes. The bottom nav is a light dock under the scrolling column, with a solid white fallback and a blur where the browser supports it. The current item is spruce text on a spruce tint, with a spruce border. `html` uses `color-scheme: light`.

A home card (`li.home`), an offer card (`li.home`), and the home detail stage (`header.stage`) open the same actions on a right-click and on a stationary press of about half a second. Moving the pointer more than about 10px cancels the press so the list can still scroll. The panel is a `popover="auto"` button group, not an ARIA menu: no `role="menu"`, no `role="menuitem"`, and no `aria-haspopup`. It does not use CSS anchor positioning. On a narrow screen it sits at the bottom. On a wide screen it sits at the pointer and flips inward at the viewport edge. A home card offers Open home, View on the listing site, and Copy address when the address is known. For the buyer and a partner it also offers Remove home last, unless a sent, acknowledged, or withdrawn request exists. An offer card offers Open home. The detail stage offers View on the listing site and Copy address, and for the buyer and a partner that same Remove home action. The home page ends with a red Remove home button for the buyer and a partner in that same case. Copy address writes the whole postal line (street, city, state, and ZIP, skipping a missing part) and shows "Copied". An example is `227 S Hague Ave, Columbus, OH 43204`. The visible listing link stays on the card. Light dismiss and Escape close the panel. Browsers without `popover` get a fixed panel instead of a polyfill.

No shader, no pointer spotlight, no entrance animation, and no component-library install.

Scores, brief fields, role copy, fetch rules, and the listing link stay as the product specs define them.

## Guide pass

The homes list control is `Add home` for every member, directly under the search title, full width. The add-home page heading and confirm button are `Add home`. The edit-home confirm button stays `Save home`. Family and realtor still cannot edit, upload, or remove a home.

Facts you entered is a sheet of label and value rows. The heading stays `Facts you entered`.

A role with no offer visibility does not get an Offers dock item. For family, `/offers` is not found. Buyer, partner, and realtor keep Offers. An empty offers page for a buyer or partner explains that the request starts on a home: Save offer, then Send to realtor, and includes the not-an-offer disclaimer. A realtor's empty page uses the acknowledge disclaimer. Offer status stays the stored word and is shown as a pill.

Partner, family, and realtor see the same brief sheets, steppers, and checkboxes as the buyer. Those controls are disabled. There is no Save brief button. The sentence is `These rules score every home.`

The static How to use Realti disclosure is gone from sign-in, create-search, and the homes list. Inside a search, a guide sits above the dock and steps through that role's screens. It can be closed and replayed from a Guide button. It is not a dock item. Sign-in and the check-email screen have no guide. The guide does not use a popover or anchor positioning.

Member rows and search-switcher rows use the same card surface as the rest of the light UI. The role and count stay one phrase.

## Out of scope

Product rules, mail, invites, offer submission, scraping, and a second search for the existing owner.
