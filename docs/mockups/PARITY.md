# Mockup parity checklist

A screen is done only when every box below holds at 390×844 (phone) and 1280×800 (desktop), checked against the reference shots in `reference/` and the artboard source in `*.dc.html`. Exact sizes, colors, and spacing come from the inline styles in the `.dc.html` files. Copy comes from `docs/specs/ui-overhaul.md` § Copy when the two differ.

Known mockup defects (do not copy them):

- "Image viaZillow" is missing a space. Render "Image via Zillow".
- The phone home detail artboard is cut off at 1720px. Comments, the offer card, and "Remove this home" are in `Detail.dc.html` below the cut. Build them.
- Mockup data (Bea, Pat, Rae, Lake Norman, the four homes) is sample data. Real screens use real data.

## Frame (PR 2), live

- [x] Phone top bar: wordmark left, avatar menu right.
- [x] Phone tab bar: Homes, Offers (realtor badge), raised Add home, Brief, People. The current tab has a tinted pill, brand color, and `aria-current`.
- [x] Desktop top nav: wordmark, search switcher, Homes / Offers / Brief / People, Add home button, avatar. No tab bar.
- [x] Account menu: name and email, All searches (hidden only when the user owns a search and has no other active membership, since `/` would redirect them straight back), Search settings, Sign out.

## Homes list (PR 4): `Main.dc.html`, `DesktopHomes.dc.html`

Reference: `phone-homes-1.jpg`, `phone-homes-2.jpg`, `desktop-homes-1.jpg`, `desktop-homes-2.jpg`.

**Header**
- [x] Phone: a "<search name> ⌄" switcher button above the title. Title "Homes" (Bricolage, 34px phone / 40px desktop). "N saved" on the right (phone). Desktop subtitle: "N saved. M are waiting on your vote."
- [x] Search field ("Address, city, or ZIP", search icon) and a Filters button with a count badge. Desktop adds a sort button ("Best fit first ⌄") next to Filters. Phone shows the sort as a text button on the result-count row ("N homes … Best fit first ⌄").
- [x] Chips: All, Your turn, Worth a look, Check these, Ruled out, each with a count. Selected = ink fill with white text. Phone scrolls them horizontally. With no brief, only All and Your turn show.

**Card**
- [x] 16:10 image with a status pill top-left (white, colored dot) and "Image via <site>" bottom-right. Phone also has a ⋯ More button top-right. No image → placeholder: ground panel, house glyph, street in Bricolage, "No photo yet." (spec § Listing image: the home page adds "Add a photo you took." for buyer and partner).
- [x] Price: Bricolage, 26px, tabular figures. Right side: a segmented fit meter (one segment per rule: green pass, gray unknown, red fail) and a label: "7 of 7 fit" (green), "6 of 7 fit" (muted) when any rule is unknown, "Misses 1 of 7" (red) when any rule fails.
- [x] Stat line: bold number plus small unit. "4 bd  3 ba  3,180 sqft  2.1 ac". Missing values are left out.
- [x] Address on one line, muted, truncated.
- [x] Ruled-out cards show a red reason line, for example "Ruled out: lot is under 1 acre" (desktop) or "Lot is under 1 acre" with an ✕ (phone).
- [x] A divider, then the verdict row: overlapping avatars, each ringed in its vote color, then "2 yes, 1 maybe" or "No votes yet". Phone shows a comment count on the right. Desktop shows a "Your turn" pill when the viewer hasn't voted.
- [x] Phone, when the viewer hasn't voted: "• Your turn to vote" plus the tally, then three 44px buttons: ✓ Yes (green tint), ? Maybe (amber tint), ✕ No (red tint). Voting updates the card at once and shows a toast with Undo.
- [x] The whole card opens the home. Inner buttons don't trigger navigation.

**Desktop layout**
- [x] A two-column card grid next to a 300px rail.
- [x] Rail, "Your brief": the brief as chips plus "Edit brief".
- [x] Rail, "People": avatar, name, role, "N to vote", plus "Invite someone" (buyer only).

**Other**
- [x] Old UI gone: no disclosure triangles, no Expand/Collapse homes, no green full-width Add home button, no "Match Not scored", no "Added by <email>" on cards.
- [x] Empty states per role (spec § Homes list).
- [x] The buyer sees the Get started card when the search is new.

## Home detail (PR 5): `Detail.dc.html`, `DesktopDetail.dc.html`

Reference: `phone-detail-1.png`, `phone-detail-2.png`, `desktop-detail-1.jpg`, `desktop-detail-2.jpg`.

**Images and header**
- [x] Phone: a 292px full-bleed hero with round white back (←), share, and ⋯ buttons. "1 of N" pill bottom-left, "Image via <site>" bottom-right.
- [x] Desktop: "← All homes" link, then a 420px rounded banner with an "All N photos" button and the credit.
- [x] Status pill (tinted, with dot) plus "Added by <name> on <date>".
- [x] Phone: price 36px. Desktop: H1 street 36px, city line 17px muted.
- [x] A stat grid with the number over a small label (beds, baths, sqft, acres; desktop adds built).
- [x] Phone: the street and city lines, then two buttons: "Open on <site> ↗" and "⧉ Copy address".

**Sections**
- [x] **Household verdict** card: a title plus the tally. Desktop adds a proportion bar. One row per voter: avatar, name, role or "(you)", a vote pill (phone) or vote word (desktop), and the vote note.
- [x] **Fits your brief** card: "N of M" in the title. Rows: a check, question, or cross icon in a tinted circle, then the rule sentence, then the home's value right-aligned. Failed rows first.
- [x] **Facts** card: a 2-column (phone) or auto-fill (desktop) definition list with formatted values, "Edit facts", and "Read from <site> on <date>."
- [x] **Conversation** card: tabs "Comments N" and "🔒 Household notes N" (no notes tab for realtor or family). A thread with avatar, name, time, and text. The composer placeholder says who can see it. A brand send button on phone, "Post" on desktop.
- [x] **Offer** card, buyer only: a brand-filled card, "Ready to make a move?", a short sentence, and a white "Ask <realtor> to write an offer" button. It opens a sheet.
- [x] "Remove this home" is a red text button at the bottom (buyer and partner), with a confirm dialog.

**Voting**
- [x] Phone: a fixed vote bar with "Your vote" plus "Edit note", and a 48px Yes / Maybe / No segmented control. The selected button is solid green, amber, or red with white text.
- [x] Desktop: a sticky right panel with the price 40px, "$N per sqft", the vote control, "Edit your vote note", "Ask <realtor> to write an offer", "Open on <site>" plus "Copy address", the one-line disclaimer, and "Remove this home" below it.
- [x] The phone tab bar is hidden on this page, and the vote bar replaces it.

## Add home (PR 6): `AddHome.dc.html`

Reference: `phone-addhome.jpg`.

- [x] An ✕ close button plus the "Add home" title. The "Listing link" label, then a 52px field with a link icon and a Paste or Clear button.
- [x] Reading shows a skeleton card. Success shows "✓ Read from <site>. Check the facts below." in green.
- [x] A preview card: thumbnail left, then price, stat line, and address.
- [x] "Check the facts": rows of label then value plus a chevron. Missing values show "Add" in brand color. Tap to edit.
- [x] A fixed bottom bar: a 52px "Add home" button, plus "<names> will see it on the list."
- [x] "Adding several homes? Paste a list of links" opens the bulk sheet.
- [x] The manual form is hidden until a link is entered or "Enter facts by hand" is chosen.

## Brief (PR 7): `Brief.dc.html`

Reference: `phone-brief-1.png`, `phone-brief-2.png`.

- [x] Title "Brief" plus "What the household needs. Every home is scored against these rules."
- [x] Price card: Minimum and Maximum tiles. A set value gets a brand border and tint.
- [x] Rooms card: Bedrooms (Any, 1+ … 5+), Bathrooms (Any, 1+, 1.5+, 2+, 3+, 4+), Garage (Any, 1+, 2+, 3+). Segmented, with the selection in ink.
- [x] Size card: Living area and Lot as min/max tiles with "min" and "max" tags.
- [x] Home type: toggle chips. Selected = brand border, tint, and ✓. Helper: "Leave all off to consider any type."
- [x] Where: a tag input with removable chips and an "Add a city" placeholder.
- [x] Must have and Nice to have switch rows (spec), plus a "More rules" row with a summary, an "N set" pill, and a chevron that opens a sheet.
- [x] Unsaved bar: an ink floating bar, "N unsaved changes", Discard, and a white "Save brief" button, shown only when dirty.
- [x] Non-buyers see the brief as sentences plus "Only <buyer> can change the brief." No disabled controls.

## Offers (PR 8): `Offers.dc.html`

Reference: `phone-offers.jpg`.

- [x] Title "Offers" plus "Requests for <realtor> to write an offer. Realti never sends anything to a seller."
- [x] Card: a 56px thumbnail, the street (truncated), "Listed at $X", and a status pill on the right.
- [x] "your price" amount (Bricolage, 28px), contingency chips, and the note.
- [x] A 3-step progress bar: Saved, Sent to <realtor>, <realtor> confirms, each with a date or "Not yet". (A draft has none, as in the artboard.)
- [x] Actions per role: "Message <realtor>" plus a red "Withdraw" text button (sent); "Send to <realtor>" (brand) plus "Edit" (draft); "Confirm" for the realtor.
- [x] Draft note: "Only <buyer> and <partner> can see a draft."

## People, sign-in, invite, switcher (PR 8)

There are no artboards for these. Build them from spec § Screens with the same tokens and components. The boxes below are the spec's (§ People; § Sign in, check email, invite, switcher; § Forms, feedback, and errors).

**People**
- [x] Title "People" (34px / 40px) with "N people in <search>." The buyer's Invite button sits beside it.
- [x] Roster rows: avatar, display name with "(you)", the email under it only when it differs, and a role badge. The buyer gets a ⋯ More menu with Remove, behind a confirm.
- [x] Pending invites with role and expiry. An invite whose email didn't go out says "Invite email didn't send" with Resend.
- [x] Invite sheet: email, a Partner / Family/friend / Realtor segmented control with what the role can see, and Send invite. Back closes it; an error keeps what was typed.
- [x] Your profile: the display name. Partners, family, and realtors see no admin controls.
- [x] Search settings (`/s/<id>/settings`): the buyer renames; everyone else reads the name. The account menu links here.

**Sign in, check email, invite, switcher**
- [x] Sign in: wordmark, "Sign in to Realti", one email field, "Email me a sign-in link". Desktop splits with a house illustration panel.
- [x] Check email: "Check your email", "We sent a sign-in link to <email>.", Use a different email.
- [x] An expired or used link (Better Auth's `?error=INVALID_TOKEN`) reads "That link expired. Send a new one." No code shows.
- [x] Invite: a card with the search name, who invited them, the role and what it can see, and Accept (or the sign-in link).
- [x] Invite expired, canceled, and for a different email: a plain sentence and one next step. The mismatch shows both emails and Sign out.
- [x] Switcher: a card per search with the first home's image, name, role, home count, and "<N> waiting on <realtor>". One-field create form with Create search.
