# Realti UI facelift

| | |
| --- | --- |
| **Status** | Shipped to production |
| **Spec path** | `docs/specs/ui-facelift.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` |

Presentation only. Routes, server actions, required copy in `lib/copy.ts`, `formatCriterion` strings, the `maxPriceCents` query (integer cents), and the offer price input (plain digits or commas) stay as they are.

## Problem

The hosted app renders Tailwind's reset with almost no control styles. Inputs, selects, and textareas are about 24px tall and transparent. Checkboxes are about 13px. Buttons are full-width transparent text. Prices print as raw dollar integers (`425000`) while criteria already use `$450,000`. Criteria, property, and status menus show storage keys (`hoa_monthly`, `eq`, `single_family`). A member row prints the email twice when the name falls back to the email. "Check your email" is only a heading. An empty Offers page is only the heading. The vote bar sits on top of the bottom nav.

## Decisions

- Subject: a household comparing houses with a realtor, on a phone. The memorable element is the price.
- Type: Atkinson Hyperlegible for body text, Fraunces for the search title and prices. Both are self-hosted through `next/font`. No runtime Google Fonts request.
- Palette: paper `#f2f5f3`, ink `#1a2823`, spruce `#146c4e` for the one primary action on a screen, line `#c7d2cc`, card `#ffffff`, floor `#e7eeea`, muted `#5e6e68`, fail `#8d3d36`.
- Controls: 16px text, at least 44px tall, a visible border, and a spruce `:focus-visible` outline. Checkboxes use `accent-color`. A label that contains a checkbox is a 44px row. Default buttons are bordered and only as wide as their label. `primary` fills spruce and stretches. `danger` is an outline in the fail color, used for delete, remove, revoke, and withdraw.
- Column stays `max-w-[40rem]`. Bottom nav is Homes, Offers, Criteria, Members. The current item uses `aria-current="page"`. Filter chips keep `aria-current="true"`.
- Displayed money uses `formatMoney` in `lib/money.ts`: en-US USD, whole dollars omit cents. Home list, home detail, offer read view, and the offers list use it. The offer price input and the cents filter param do not.
- Criteria menus show `fieldPhrase` and `operatorPhrase`. Option values stay the keys. Operator words: eq "is", gte "at least", lte "at most", between "between", in "is one of", not_in "is not". Property and status menus use the same words as `formatCriterion`.
- A member email is printed a second time only when the display name differs from it.
- Check-email keeps the heading "Check your email" and adds a sentence plus a link back to the form. The empty offers page keeps the heading "Offers" and adds one sentence pointing at a home.
- The vote bar sticks above the nav, on its own surface, and does not share the nav's box.

## Out of scope

Product rules, mail, invites, offer submission, scraping, and a second search for the existing owner.
