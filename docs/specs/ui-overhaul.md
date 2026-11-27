# Realti UI overhaul

| | |
| --- | --- |
| **Status** | Approved in chat on 2026-10-13. On the same day the user chose to drop the browser User-Agent retry and to add `homes.image_url` to the shared production database. Open: moving deploys to a git remote. |
| **Spec path** | `docs/specs/ui-overhaul.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md`, `docs/specs/buyer-brief.md`, `docs/specs/home-list.md`, `docs/specs/decision-room.md`, `docs/specs/family-role.md` |
| **Supersedes** | All of `docs/specs/ui-facelift.md`. The layout, control, and copy rules in `shared-search.md` § Screens, `home-list.md` § card body, and `decision-room.md` § Home and § List. "The listing sites keep the photos" in `decision-room.md`. Where this spec and an earlier one disagree about how a screen looks or reads, this spec wins. |
| **Superseded in part by** | `docs/specs/product-vision.md` lifts the notifications and activity feed non-goal. |
| **Mockups** | https://claude.ai/artifact/JfbmUWZt4gfT9fJLpxrfBV (phone and desktop). Mockup data is invented. |

Product rules stay as the earlier specs define them: roles and permissions, brief scoring and piles, offer states, the listing read's hosts, caps, and address matching, invites, and mail. This spec changes how those rules look, read, and respond, and adds one stored field (the listing image URL).

## Problem

A walkthrough of production on 2026-10-13, signed in as the buyer, found:

- **No app frame.** No logo, header, back button, or account menu. The search name is the page's H1, so the owner named the search "Realti - Searching for Homes, Made Simpler" to get a title. On desktop the app is a 640 px column in a 1440 px window with a phone dock at the bottom.
- **No pictures.** Not one image on any screen. Every home looks the same.
- **The list hides what people compare.** A collapsed card shows a disclosure triangle, the address, the price, and "Added by <email> · <timestamp>". Beds, baths, size, fit, votes, and status appear only after expanding. The expanded card repeats the price twice and lists City, State, and ZIP rows under an address that already has them. "Expand homes" and "Collapse homes" buttons sit above the list. Each card says "Match Not scored" next to "7 of 7".
- **The home page is every form at once.** Vote note, three vote buttons, household note, comment box, and the full offer form (price, five contingencies, note, two paragraphs of disclaimer) are all open. The fit list sits below the offer form. "Lot sqft 333234" and "Sqft 3503" are unformatted. "Your summary. Do not paste the listing description." renders as if it were the summary. A full-width red "Remove home" bar ends the page.
- **The brief is 18 steppers.** Min and max steppers for price, beds, baths, area, lot, garage, parking, stories, and price per sqft, then four paragraphs of rules about commas and zeros. Changes are lost unless the user scrolls to "Save brief". The page ends with "No must-haves or must-nots yet." under seven active rules.
- **Add home shows three forms.** A URL field with a "Read this listing" button, a 10-field manual form, and a bulk-paste box, all at once.
- **A guide covers the screen.** A six-step overlay of instruction paragraphs on first visit, then a permanent "Guide" bar above the dock on every screen.
- **People are emails.** "jonathanrannabargar@gmail.com Buyer". Renaming the search is the first thing on the Members page.
- **Errors lose work and speak in codes.** A validation error redirects with `?error=` and drops what the user typed. Several screens print raw codes (`invite_revoked`, `validation`, `https_required`). Nothing shows a pending state.

## Goals

- Look and behave like a consumer product people already know: Zillow and Redfin vocabulary for homes and filters, and a phone app's frame and navigation.
- Put the household's decision first: who voted what, how each home fits the brief, and whose turn it is.
- Show every home with a picture.
- Phone first at 390 px, with a real desktop layout from 1024 px.
- Never lose what a person typed. Every action shows that it is working, then shows that it worked.

## Non-goals

These stay out of this spec. Follow-ups are listed under Beyond the UI.

- Compare view, map, activity feed, notifications, swipe-to-vote deck. Superseded by `docs/specs/product-vision.md`: notifications and the activity feed become the P1 weekly digest. Compare view, map, and the swipe deck stay out of this spec.
- Dark mode. The app stays light (`color-scheme: light`).
- Changes to roles, scoring, piles, offer states, or mail content.

## Design system

### Tokens

Defined once as CSS custom properties in `app/globals.css` and exposed to Tailwind 4 through `@theme`.

| Token | Value | Use |
| --- | --- | --- |
| `--ground` | `#F4F5F3` | Page background |
| `--surface` | `#FFFFFF` | Cards, sheets, bars |
| `--ink` | `#18212B` | Text, selected chips, segmented selection |
| `--muted` | `#5B6470` | Secondary text (5.9:1 on white) |
| `--line` | `#E3E6E1` | Card borders; `--line-strong` `#DCE0DB` for inputs |
| `--brand` | `#1F4E5A` | Primary buttons, active nav, links, focus ring |
| `--brand-tint` | `#E2ECEE` | Active nav pill, selected toggle chips |
| `--yes` / `--yes-tint` | `#1E7A4F` / `#E6F2EB` | Yes votes, passed rules |
| `--maybe` / `--maybe-tint` | `#C7861A` / `#FBF0DC` | Maybe votes, pending status. Text on tint uses `#8A5708`. |
| `--no` / `--no-tint` | `#B4382F` / `#FBE6E3` | No votes, failed rules, destructive actions. Text uses `#A8352C`. |
| `--unknown` | `#CDD2D6` | Unknown rule segments |

Green, amber, and red mean vote and fit only. They are never the brand color. Every color signal also has a word or an icon.

Radius follows hierarchy: cards and sheets 18 px, buttons and inputs 12 px, chips and pills fully round, thumbnails 12 px. Cards use a 1 px `--line` border and no shadow. Only floating surfaces cast a shadow: the desktop decision panel, sheets, toasts, and the unsaved-changes bar.

### Type

- **Geist** (UI and numbers) and **Bricolage Grotesque** (prices, page titles, section titles, wordmark), both through `next/font/google` so they are self-hosted at build time. No runtime font request. Fraunces and Atkinson Hyperlegible are removed.
- Scale: 12, 13, 14, 15, 16, 19, 22, 26, 34, 40 px. Body text is 15 px on phone and 16 px on desktop. Inputs are at least 16 px so iOS does not zoom.
- Prices and counts use `font-variant-numeric: tabular-nums`.
- Sentence case everywhere. No all-caps labels.

### Components

Adopt shadcn/ui, copied into `components/ui/` and restyled with the tokens. This replaces `ui-facelift.md`'s "no component-library install". New dependencies: `radix-ui`, `vaul` (drawer), `sonner` (toasts), `lucide-react` (icons), `class-variance-authority`, `clsx`, `tailwind-merge`.

Primitives: Button (primary, secondary, ghost, destructive), Input, Textarea, Label, Select, Segmented control (Radix ToggleGroup), Toggle chip, Tabs, Drawer (bottom sheet on phone) that becomes a Dialog at 768 px and up, Popover, Avatar and avatar stack, Badge, Skeleton, Toast.

Product components in `components/realti/`: `HomeCard`, `HomeImage` (image with credit and fallback), `FitMeter`, `VoteStack`, `VoteControl`, `PriceText`, `StatLine`, `RuleRow`, `AppHeader`, `TabBar`, `DesktopNav`, `EmptyState`, `UnsavedBar`.

### Motion

Only in answer to an action: sheets slide, toasts enter, a vote button fills, and the card's verdict updates. 150 to 220 ms ease-out. All of it is off under `prefers-reduced-motion: reduce`. No entrance animations.

## App frame and navigation

- **Phone (below 1024 px).** A top bar holds the wordmark (links to the homes list), a People button beside the account avatar, and the account avatar, which opens a menu with the member's name and email, Search settings, and Sign out. The homes list header has a search switcher button with the search name. The People button shows up to three member avatars, has the accessible name **People**, and links to `/s/[searchId]/members`. The bottom tab bar has Homes, Offers, Add home (a raised center button), Plan, and Brief for buyer, partner and active agent, with `aria-current="page"` on the current tab. Family has Homes, Add home and Brief: three items, with neither Offers nor Plan. The same five-or-fewer set reaches the iPhone tab bar. For a realtor, the Offers tab shows a count badge of sent requests waiting on them. Other roles get no badge, because Realti does not track which requests a member has seen.
- **Desktop (1024 px and up).** A top nav holds the wordmark, the search switcher, the Homes, Offers, Plan, Brief, and People links (family has neither Offers nor Plan), an Add home button, and the avatar menu. There is no bottom dock. Content is at most 1280 px wide with 32 px side padding.

Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

- **Sub-pages.** Home detail, Add home, and Edit facts replace the tab bar with their own bottom bar (vote bar, Add home, Save facts) and show a back or close control top-left.
- **Guide.** The guide overlay, the Guide bar, `app/guide.tsx`, and `lib/guide.ts` are removed. A "Get started" card sits at the top of an empty or new search for the buyer, with three steps: add a home, set your brief, invite your household and realtor. Each step is checked when done, and the card can be dismissed. Other roles get role-aware empty states instead.

## Screens

### Homes list (`/s/[searchId]`)

- **Header.** Search switcher button ("<search name>" plus a chevron), "Homes" title, and "<N> saved". Desktop adds a subtitle: "<N> saved. <M> are waiting on your vote."
- **Find.** A search field ("Address, city, or ZIP"; same `q` as today) and a Filters button with a count badge. Filters open in a sheet (phone) or dialog (desktop) holding today's narrowing controls: match, my vote, status, minimum beds, maximum price. The sheet's button reads "Show <N> homes".
- **Piles.** One row of chips: All, Your turn, Worth a look, Check these, Ruled out, each with a count. Each chip is a toggle with `aria-pressed`. Your turn is homes the viewer has not voted on (today's `myVote` filter). The pile chips use the brief piles from `buyer-brief.md`, scored with the brief on screen: the saved brief, or the starter until Save brief, as on the home page (`decision-room.md`). With no rule in that brief they are hidden and only All and Your turn show.
- **Sort.** A sort button: Best fit (default; failed rules ascending, then passed rules descending, then newest), Newest, Price low to high, Price high to low. This is a new control and is kept in the URL as `?sort=`.
- **Group by.** Today's `group` options (city, status, type, site, added by) move into the Filters sheet. Groups render as section headings over the same cards.
- **Card.** The whole card links to the home. From top to bottom:
  - Image (16:10, or the "No photo yet." placeholder) with a status pill top-left, a More button top-right (opens today's hold-menu actions as a popover on desktop and a sheet on phone), and "Image via <site>" bottom-right.
  - The price (26 px Bricolage) on the left and the fit meter on the right: one segment per brief rule (passed, unknown, failed) and a label: "7 of 7 fit", "6 of 7 fit" when some are unknown, or "Misses 1 of 7" in red when any rule fails.
  - The stat line: "**4** bd  **3** ba  **3,180** sqft  **2.1** ac". Missing values are left out, not shown as dashes.
  - The address, single line, truncated.
  - For a ruled-out home, the first failed rule in red: "Lot is under 1 acre".
  - The verdict row: a vote avatar stack (a ring in the vote color, the vote word in a tooltip and in the summary), then "2 yes, 1 maybe" or "No votes yet", and a comment count on the right.
  - When the viewer has not voted: "Your turn to vote" plus Yes, Maybe, and No buttons on the card. Voting from the card is optimistic and shows a toast with Undo.
- **Removed.** The disclosure triangle, Expand homes and Collapse homes, "Added by <email> · <timestamp>" on the card (it moves to the home page), the duplicated price, the City/State/ZIP rows, and "Match Not scored".
- **Desktop.** Cards sit in a grid (`minmax(340px, 1fr)`) beside a 300 px household rail: the brief as chips plus Edit brief, then each person with "<N> to vote", plus Invite someone for the buyer. Until the buyer saves a brief, the chips are the starter's and a muted line says "Starter brief. Review and save it to make it yours." with Review brief (others read "Starter brief. <buyer> hasn't saved one yet."). The Get started brief step stays open until Save brief.
- **Empty.** Everyone sees "No homes yet", then "Paste a link from Zillow, Redfin, or Realtor.com to add the first one.", then an Add home button. That includes family, who can add a home and have Add home in their tab bar (`docs/specs/family-role.md`). An empty filter result says "No homes match these filters" with a Clear filters button.

### Home detail (`/s/[searchId]/homes/[homeId]`)

From top to bottom (phone), or left column plus right rail (desktop):

1. **Images.** A swipeable hero (phone, 292 px high) or a 420 px banner (desktop) showing uploaded photos first, then the listing image. It has a "1 of N" counter, "Image via <site>" on the listing image, and back, share, and More buttons over the image on phone. Tapping opens a full-screen viewer. Buyer and partner get "Add photos" (the upload flow the server already supports: token route, then complete), with the existing photo helper sentence.
2. **Header.** Status pill and "Added by <name> on <date>". On phone, the price is 36 px. Below it sit a stat grid (beds, baths, sqft, acres, and on desktop year built), the street line and the city line (the desktop H1 is the street), and Open on <site> plus Copy address buttons.
3. **Household verdict.** A card with one row per member who voted: avatar, name, role, vote pill, and vote note. Members who have not voted are listed as "Not voted yet". On desktop a Yes/Maybe/No proportion bar sits under the title.
4. **Fits your brief.** One row per rule: an icon (check, question mark, or cross), the rule in words ("3 or more beds"), and the home's value ("4"). Failed rules sort first, then unknown, then passed. An unknown row links to Edit facts with that field focused.
5. **Facts.** A two-column definition list with formatted values (the lot in acres, "2.1 acres", like the stat grid; "$1,887 a year", "None" for HOA 0), then "Read from <site> on <date>." Edit facts is a link for buyer and partner. Empty facts are left out, and the summary shows only when it has text.
6. **Conversation.** Tabs: "Comments <N>" (visible to everyone) and "Household notes <N>" with a lock icon (hidden for realtor and family, as today). Each tab has its own composer, whose placeholder says who can see it.
7. **Offer request.** For the buyer, a brand-colored card titled "Ready to make a move?" with an "Ask <realtor first name> to write an offer" button that opens the offer form in a sheet: price, contingency toggle chips, note, and Save draft and Send to <realtor> buttons. A home that already has a request shows its status card (see Offers) instead. A partner sees the draft read-only. Realtors and family see what `shared-search.md` allows. When the search has no realtor, a request can't go anywhere: the card (and the desktop decision panel) reads "Invite your realtor to send offer requests." with a primary Invite realtor button, which opens People with the invite sheet on Realtor (`/s/<id>/members?invite=realtor`), and a secondary Start a draft that opens the offer sheet. There, and on a saved draft's actions, Send is disabled with "Invite a realtor before sending."
8. **Remove this home.** A red text button at the bottom, for buyer and partner as today. It opens a confirm dialog ("Remove 118 Dogwood Hollow Rd? Votes, notes, and comments on it are deleted."), then returns to the list with a toast. When a request was sent, the button is replaced by today's stay sentence.

The **vote bar** is fixed at the bottom on phone: "Your vote", a Yes/Maybe/No segmented control (48 px, `aria-pressed`), and an "Add note" or "Edit note" button that opens a sheet with the vote note and Clear vote. On desktop, the right rail is a sticky decision panel: price, price per sqft, the vote control, the note link, the offer button, Open on <site>, Copy address, and the one-line offer disclaimer.

### Add home (`/s/[searchId]/homes/new`)

- A single link field with a Paste button, using the Clipboard API where allowed. A valid https link is read as soon as it is pasted or typed (with a 400 ms debounce); no Read this listing button is needed. While it reads, a skeleton card shows "Reading Zillow…".
- On success: a preview card with image, price, stat line, and address, then "Check the facts", a list of rows (Price, Beds, Baths, Living area, Lot, Home type, Status, HOA, Garage, Year built, Stories). Each row shows the value or an "Add" link, and tapping a row edits it inline. Facts read from the page carry a small "from <site>" tag; facts the person typed do not.
- On a blocked read or a different home, today's notices apply, with the address filled from the link. On a non-listing host: "Saved as a link. Add the facts you want to compare."
- The fixed bottom bar has an Add home button and the line "<other member first names> will see it on the list." Add home stays unavailable until the listing link is trimmed and non-blank, including when an address or other facts were entered by hand. Keep `aria-disabled`, keyboard focus and the click/Enter submission guard; show "Add a listing link, even when entering facts by hand." while the link is blank. Any valid HTTPS link can accompany manual facts, including one Realti cannot read; non-blank invalid links retain the existing validation/error behavior.
- "Adding several homes? Paste a list of links" opens the bulk import in a sheet (today's behavior and caps).
- The manual form is not shown until a link is entered or the person picks "Enter facts by hand".
- A duplicate shows today's duplicate copy in an inline alert with a link to the existing home.

**RLT-179 readiness amendment.** Claude settled this in review on 2026-11-27, under the owner's standing instruction to work autonomously; the owner can reverse it. The server and schema have never supported address-only saves, so the previous address-only readiness promise produced an error. This is a web form/copy correction; `saveHome`, the API and schema stay unchanged. Address-only homes (for example, a home seen on a drive-by) are queued as an owner decision: they would need nullable `source_url` plus a duplicate key, not a synthetic link in this fix. The first failing browser test is `tests/ui/add-home.spec.ts`: **“an address typed by hand still needs a listing link before Add home”**. Verify blank/whitespace links, retained manual facts, keyboard guards and valid-link saves on phone and desktop, including axe and the full web gate.

### Brief (`/s/[searchId]/criteria`, labeled Brief)

Sections, each a card:

- **Price.** Minimum and maximum fields, with a currency mask and presets in a select sheet (No min, $100k steps to $1M, then $250k steps).
- **Rooms.** Bedrooms (Any, 1+, 2+, 3+, 4+, 5+) and Bathrooms (Any, 1+, 1.5+, 2+, 3+, 4+) as segmented controls, and Garage (Any, 1+, 2+, 3+). These set the minimums. The maximums move to More rules.
- **Size.** Living area and Lot minimum and maximum, as selects with typed entry (sqft, acres).
- **Home type** and **Listing status.** Toggle chips. All off means any, and the sentence says so.
- **Where.** Cities, states, and ZIPs as tag inputs: type, then Enter or comma.
- **Must have** and **Nice to have.** The trait toggles from `buyer-brief.md` (forced air, crawl or basement, few neighbors, no HOA, no subdivision, outside city limits, little carpet, quiet road; outbuilding, fenced, finished basement, appliances) as switch rows.
- **More rules.** A sheet with the remaining min/max numbers: beds and baths maximums, parking, stories, price per sqft, year built, days on market, HOA maximum, tax maximum. The row shows "<N> set".

Changing anything shows an unsaved-changes bar above the tab bar: "<N> unsaved changes", Discard, and Save brief. Leaving the page with unsaved changes asks first. After saving, a toast reads "Brief saved. Scores updated." For partner, family, and realtor, the page shows the brief as sentences ("Up to $600,000", "3 or more beds", and so on) with no controls and no disabled steppers, plus "Only <buyer first name> can change the brief."

### Offers (`/s/[searchId]/offers`)

Offer request cards sorted by activity, as today. Each card has the home thumbnail, address, and list price; a status pill (Draft, Waiting on <realtor>, Confirmed by <realtor>, Withdrawn); "your price" in large type; contingency chips; the note; and a three-step progress line: Saved, Sent to <realtor>, <realtor> confirms, each with its date. Actions follow the role rules: the buyer gets Send to <realtor> or Edit on a draft and Withdraw on a sent request, and the realtor gets Confirm. The page subtitle carries the disclaimer: "Requests for <realtor> to write an offer. Realti never sends anything to a seller." For the empty state, buyer and partner see "No offer requests yet. Open a home and choose Ask <realtor> to write an offer." The realtor sees "When <buyer first name> asks you to write an offer, it shows up here." With no realtor in the search, the buyer sees "Invite your realtor to send offer requests." with Invite realtor, and the partner sees "<buyer> can invite your realtor from People."

### People (`/s/[searchId]/members`, labeled People)

- Roster rows: avatar, display name (email under it only when it differs), role badge, and for the buyer a More menu with Remove.
- Pending invites, with "Invite email didn't send" and Resend when delivery failed.
- The buyer's Invite button opens a sheet with email, a role segmented control (Partner, Family, Realtor, each with a one-line description of what it can see), and Send invite.
- Your profile: display name. While the viewer has none, a line above the field reads "Add your name so people see it instead of your email."
- Search settings (rename the search) moves to the account menu and a `/s/[searchId]/settings` page. Sign out moves to the account menu.

### Sign in, check email, invite, switcher

- **Sign in.** Wordmark, "Sign in to Realti", an email field, and "Email me a sign-in link". Desktop shows a split layout with a house illustration panel.
- **Check email.** "Check your email", then "We sent a sign-in link to <email>.", then Use a different email. Expired or used links land here with "That link expired. Send a new one." (Better Auth's `?error=` is read, not dropped.)
- **Invite.** A card with the search name, who invited them, the role and its description, and Accept. Revoked, expired, and mismatched states get plain sentences with one next action. No raw codes.
- **Switcher (`/`).** Search cards with the first home's image, name, role, home count, and "<N> waiting on <realtor>". The create-search form has one field and a Create search button.

### Errors, loading, not found

Add `app/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx` (restyled), and `loading.tsx` skeletons for the list and the home page. Error pages say what happened and offer Try again or Back to homes. An empty state inside a page (no homes, no matches, no offer requests) is a dashed card (`EmptyState variant="card"`); a page that is only an empty state (not found, errors) stands unboxed.

## Listing image

- **Capture.** When the listing read (`lib/listings/read-listing.ts`) gets a page for the matching home, it takes the first that passes the allowlist of: the matching JSON-LD residence's `image` (a string, an array, or an ImageObject), then `og:image`, then `twitter:image`. The residence's own image comes first because `og:image` can be a generic site image. `og:image` and `twitter:image` count only when the page names this home as its own: its `og:url`, or its canonical link when there is no `og:url`, is a link on the same site whose street and city match the pasted link by the address rules in `decision-room.md`. Otherwise they could be the photo of another home that lists this one as similar or nearby. It keeps the image only if it is an absolute https URL of at most 2000 characters, in plain ASCII with no credentials or port, whose host is exactly that site's image host: Zillow `photos.zillowstatic.com`, Redfin `ssl.cdn-redfin.com`, Realtor.com `ap.rdcpix.com`. Other subdomains and the listing site's own pages are refused. Nothing else is fetched to get it.
- **Store.** New nullable column `homes.image_url` (text, at most 2000 characters, `https://` check), migration `0008`. It is filled on save and on Edit facts when re-read. A failed or mismatched read stores nothing.
- **Show.** A plain `<img>` with `loading="lazy"`, `decoding="async"`, and `referrerpolicy="no-referrer"`, never through `next/image` and never copied to Blob storage, so Realti does not re-host it. It is credited "Image via <site>". On load error, the card falls back to the placeholder. Uploaded photos take precedence.
- **Fallback.** A ground-tinted panel with a house glyph, the street in Bricolage, and "No photo yet." (Realti keeps no record of whether a link was ever read, so it doesn't say the link had none.) Where buyer and partner can add a photo right there, the home page's hero with Add photos, it adds "Add a photo you took." A list card has no add-photo control, so it doesn't ask.
- **Backfill.** Homes saved before capture have no image. On the homes list, buyer and partner see "<N> homes don't have photos yet." with a Get listing photos button when any listing-site home has no `image_url` and no uploaded photo. It reads up to 12 of those homes, newest first and one at a time, with the same single read (identified agent, same allowlists), and stores only `image_url`, and only when the read matched the home and its image passed the allowlist. Facts and their provenance never change, so nothing the household corrected is overwritten. A refused or mismatched read stores nothing. A toast reads "Found photos for <X> of <Y> homes." and, when some were missed, adds "Listing sites limit how often Realti can read them, so try again in a few minutes." (Zillow lets only a few reads through in a row.) Realtor and family get no button, and the command refuses them (`refreshListingImage` in `lib/homes/listing-photos.ts`).
- The photo upload helper copy stays: members upload only photos they took or have rights to use.

## Forms, feedback, and errors

- Server actions return `{ ok: false, code, field? }` to the form through `useActionState` instead of redirecting with `?error=`. The form keeps every value and shows the message under the field.
- Every submit button shows a pending state (`useFormStatus`): a spinner and the same label, disabled.
- Success shows a toast whose verb matches the button: Add home → "Home added", Save brief → "Brief saved", Send to Rae → "Sent to Rae".
- Votes and pile changes are optimistic (`useOptimistic`) and roll back with an error toast on failure.
- Destructive actions (remove home, remove member, revoke invite, withdraw request, delete note or comment) confirm in a dialog. Deleting a note or comment shows Undo for 5 seconds instead of a dialog.
- `lib/errors.ts` maps every command code to a sentence. No screen renders a raw code.

## Copy

Plain, sentence case, active voice. `lib/copy.ts` stays the single source. These replace the exact strings in earlier specs:

| Where | Copy |
| --- | --- |
| Tab names | Homes, Offers, Brief, People |
| Offer disclaimer | "An offer request goes to <realtor> only. It is not an offer, and nothing is sent to the seller." |
| Vote note helper | "Everyone in this search sees your note, including <realtor>." |
| Household notes helper | "Only your household sees these. <realtor> doesn't." |
| Comment placeholder | "Comment, <realtor> can see this" |
| Empty list | "No homes yet" / "Paste a link from Zillow, Redfin, or Realtor.com to add the first one." |
| Link field helper | "Zillow, Redfin, Realtor.com, or any listing page." |
| Remove | "Remove this home" |
| Duplicate | "This home is already saved." + "Open it" link |
| Brief, read-only | "Only <buyer> can change the brief." |

`<realtor>` is the realtor's first name, or "your realtor" when the search has none. `<buyer>` is the buyer's first name. Every screen, sentence, and toast names a person the same way: the first word of their display name, or their email's local part when they have none (`personName` and `realtorName` in `lib/names.ts`). The People roster and the account menu also show the full display name and the email.

## Accessibility and responsive floor

- Touch targets are at least 44 by 44 px. The vote control and primary buttons are 48 px tall.
- Visible `:focus-visible` ring: 2 px `--brand`, 2 px offset.
- Text contrast is at least 4.5:1, and 3:1 for 24 px and up.
- Vote, fit, and status always carry a word or an icon as well as a color.
- Sheets trap focus, close on Escape and on the Back gesture, and return focus to their trigger.
- Pages work from 320 px to 1920 px with no horizontal scroll. The design widths are 390 px (phone) and 1280 px (desktop).
- `lang="en"`, `noindex, nofollow`, and no third-party scripts, as before.

## Testing

- New Playwright specs in `tests/ui/` run at 390×844 and 1280×800 against the PGlite dev server, seeded with a buyer, partner, family member, and realtor, homes with and without images, a brief, votes, notes, and offer requests. They query by role and label (`getByRole('button', { name: 'Yes' })`), not by class or raw HTML. Each spec's `describe` names `docs/specs/ui-overhaul.md`.
- `@axe-core/playwright` checks each screen, with no serious or critical violations allowed.
- `tests/ui/facelift.test.ts` and `tests/ui/walkthrough.test.ts` are replaced. Server-rendered string tests that assert superseded copy or classes are updated to this spec's copy table. Command-layer tests (`tests/homes`, `tests/brief`, `tests/offers`, `tests/authz`, and others) do not change, except for new tests on `image_url` capture and on action results replacing redirects.
- Unit tests cover the formatters (`formatMoney`, `formatSqft`, `formatAcres`, rule sentences, stat line) and the `lib/errors.ts` code map.

## Beyond the UI

Found by a code audit on 2026-10-13 and checked against the source. **In plan** means a PR below covers it.

| Severity | Finding | Recommendation | In plan |
| --- | --- | --- | --- |
| High | Production deploys from a local folder with `vercel` and has no git remote. Until today, two days of work existed only as uncommitted files in Grok's clone. CI never runs and has no build step. | Push to a private GitHub repo, connect Vercel's Git integration so `main` deploys and PRs get previews, and add `next build` to CI. | Follow-up (needs your GitHub OK) |
| High | Migration drift: `0006` and `0007` journal entries are hand-written, with round-number timestamps and no snapshots. The `0005` snapshot predates the brief and family role. The next `drizzle-kit generate` emits wrong DDL. Whether production has `0007` is unverified (without it, a family invite fails). | Rebuild the snapshots from the current schema, add `db:generate` and `db:migrate` scripts, and check production's migration table. | PR 1 |
| High | The listing read retried with a spoofed Chrome User-Agent when Zillow, Redfin, or Realtor.com blocked or challenged it. Any member can trigger a read with no rate limit. Retrying as a browser evades those sites' bot blocking, which is a legal and IP-reputation risk for a hosted app. | Drop the browser-UA retry and keep the identified agent (done in PR 3, approved 2026-10-13). On a block, fill the address from the link. Rate-limit reads per member. | Retry removed in PR 3; read limit is a follow-up |
| High | Photo upload is built on the server but has no UI. | Detail page "Add photos". | PR 5 |
| High | Validation errors wipe typed input. Destructive actions have no confirm or undo. | Forms section above. | PRs 4–8 |
| Medium | Raw codes on screen (`invite_revoked`, `validation`, `https_required`). Silent failures: a failed magic-link email still shows "Check your email", a failed invite email isn't shown, and expired links drop Better Auth's error. | `lib/errors.ts`, error states above. | PRs 2, 8 |
| Medium | Rate limiting is in-memory (useless on serverless). Magic links allow 1000/hour. Sign-up is open unless `SIGNUP_ALLOWLIST` is set. | Better Auth database or Redis rate-limit storage, a tighter magic-link limit, and a check that the allowlist is set in production. | Follow-up |
| Medium | The list and home pages each run about 16–18 sequential queries, and session plus membership checks run three times per request. | `cache()` the session and membership per request, batch the list's vote, comment, and photo counts, and enable Better Auth's cookie cache. | Follow-up |
| Medium | `updateHome` reads outside a transaction and rewrites every column, so concurrent edits overwrite each other. Read facts are stamped as user-entered. | Write only changed fields inside a transaction, and record provenance `listing` vs `user`. | Follow-up |
| Medium | No error tracking or env validation. A missing `BETTER_AUTH_URL` puts localhost links in emails. Logs carry plaintext emails and drop error causes. There are no CSP or HSTS headers, and `middleware.ts` uses a name deprecated in Next 16. | Sentry or Vercel monitoring, Zod env validation at boot, log redaction, security headers, rename to `proxy.ts`. | Follow-up |
| Medium | Duplicated helpers: the UUID regex 13 times, dollars-to-cents 4 times, the Postgres error-code helper 4 times. The offer email prints "$450000 (45000000 cents)". `lib/homes/commands.ts` is 923 lines. | Consolidate into `lib/`, fix the email money format, and split commands by aggregate. | Partly PR 2; rest follow-up |
| Medium | The legacy criteria system has no UI but still renders "Match Not scored". | Remove it from the UI now. Drop the table in a later migration. | PR 4 |
| Low | `eslint .` fails with 3 errors (`app/guide.tsx:27`, `app/hold-menu.tsx:46`, `tests/ui/facelift.test.ts:39`). | Fixed by removal or rewrite. | PR 1 |
| Product | No notifications or activity feed (only offers send email), no compare view, no map, no monthly-cost estimate, no listing refresh, no app manifest or icons. | A "What's new" feed and an email digest come first, then compare. A web app manifest and icons ship in PR 2. | Follow-up (manifest in PR 2) |

The audit found authorization solid: every command checks membership and role, home-scoped operations re-check `search_id`, and realtor and family are excluded from household notes on read and write.

## PR plan

Each PR starts with failing tests whose `describe` names this spec, and is done when `npm test`, `npm run typecheck`, `npm run lint`, and the Playwright specs pass and review reports no open issues. Branches stack on `feature/ui-overhaul`.

1. **chore: repair migrations and lint.** Rebuild drizzle snapshots, add db scripts, fix the three lint errors, and ignore `.playwright-mcp/`.
2. **feat: design system and app frame.** Tokens, fonts, shadcn primitives, `AppHeader`, `TabBar`, `DesktopNav`, account menu, toasts, `lib/errors.ts`, error, loading, and not-found pages, the manifest and icons, and removal of the guide. Screens not yet rebuilt keep their old styles under a `.legacy` wrapper until their PR.
3. **feat: listing image.** `homes.image_url` with migration `0008`, capture during the read (residence image, else a page-level image only when the page's canonical URL names the home; exact CDN hosts), re-validation on save and read, and removal of the browser-UA retry with one total read budget. `HomeImage` (credit and fallback) ships with the first screen that shows images (PR 4). The per-member read limit needs persistent storage and is a follow-up.
4. **feat: homes list.** The Get started card, cards, pile and Your turn chips, the filter sheet, sort, group by, quick vote with undo, the desktop grid and household rail, and empty states.
5. **feat: home detail.** Images and photo upload, header, verdict, fit rows, facts, conversation tabs, the vote bar and desktop decision panel, the offer sheet, and remove with confirm.
6. **feat: add home.** Paste-to-read, the preview card, check-the-facts rows, the bulk sheet, preserved input, and Edit facts in the same style.
7. **feat: brief editor.** Segmented, select, chip, tag, and switch controls, the More rules sheet, the unsaved-changes bar, and the read-only sentence view.
8. **feat: offers, people, sign-in, invite, and switcher.** Offer cards with progress, the invite sheet with role descriptions, delivery-failure states, the settings page, the auth screens, and the final copy pass.
