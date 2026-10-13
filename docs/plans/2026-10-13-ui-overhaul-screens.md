# UI overhaul screens (PRs 4–8) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan.

**Goal:** Rebuild every screen to match the approved mockups, with each screen checked item by item against `docs/mockups/PARITY.md`.

**Architecture:**
- PR 4 lands first. It brings the list data additions, the shared product components, the quick-vote action, and a richer e2e seed, then rebuilds the homes list.
- PRs 5–8 then run in parallel worktrees, each owning its routes.
- Shared components live in `components/realti/`. Primitives live in `components/ui/`.
- No page gets new components while its `<main>` still has the `legacy` class. Remove `legacy` from a page in the same commit that rebuilds it.

**Sources of truth, in order:**
1. `docs/specs/ui-overhaul.md`: behavior and copy.
2. `docs/mockups/*.dc.html`: exact sizes, colors, spacing, and markup. Read the inline styles.
3. `docs/mockups/reference/*`: how each screen should look.
4. `docs/mockups/PARITY.md`: the acceptance checklist.

**Every screen PR must:**
- Write failing tests first. Each `describe` is `"docs/specs/ui-overhaul.md"`.
- Pass `npm test`, `npm run typecheck`, `npm run lint`, and `npx playwright test`. When running in parallel, set `E2E_APP_PORT` and `E2E_DB_PORT` to unique values per worktree.
- `npx next build` succeeds, with the test env vars from `playwright.config.ts` (`DATABASE_URL`, `AUTH_SECRET`, `BETTER_AUTH_URL`). Restore `next-env.d.ts` afterwards.
- Capture screenshots at 390×844 and 1280×800 of every state in its PARITY section, then go through each PARITY box and report pass or fail with the screenshot that proves it.
- Run axe on its screens with no serious or critical violations.
- Never render a raw error code. Use `errorMessage(code)` from `lib/errors.ts`.
- Keep the product rules from the earlier specs: roles, scoring, offers, and visibility. The command layer (`lib/**`) changes only where this plan says so.

---

## PR 4: homes list

Branch `feature/ui-overhaul-4-list`, stacked on PR 3.

### 4.1 List data and sort
- Extend `HomeListItem` (`lib/homes/commands.ts`, `listHomes`):
  - `voters: { userId: string; name: string; role: Role; vote: "yes" | "maybe" | "no" }[]`, built from `readListVotes`. It lists active members only, in role order buyer, partner, family, realtor, then by name.
  - `fit: { pass: number; fail: number; unknown: number; total: number } | null`, from the brief score's rules. It is null when there is no brief.
  - `missLabel: string | null`, the first failed rule as a short sentence. Reuse an existing label if one exists.
  - `commentCount: number`.
  - `imageUrl` already exists from PR 3.
- Votes are visible to every member, so nothing changes for visibility.
- Add `lib/homes/sort-list.ts` with `sortHomes(homes, sort: "fit" | "new" | "price-asc" | "price-desc")`.
  - **"fit"**: fewest failed rules first, then most passed, then fewest unknown, then newest.
  - **Price sorts**: homes with no price go last.
- Unit tests cover each field and each sort, including ties and nulls.

### 4.2 Shared product components (commit separately; PRs 5–8 depend on it)

First, the primitives the spec lists that PR 2 didn't build. They go in `components/ui/`, styled with the tokens, with the same render-to-string tests as the others:

| Primitive | Built on | Notes |
| --- | --- | --- |
| `Select` | Radix Select | Token-styled: a 44px trigger with `rounded-control` and `border-line-strong`, and content with `shadow-float`, like `DropdownMenu`. |
| `ToggleChip` | a `<button type="button" aria-pressed>` | Styled like the Brief's home-type chips in `docs/mockups/Brief.dc.html`: fully round; selected adds the brand border, the tint, and a ✓. |
| `Switch` | Radix Switch | The Brief's Must have and Nice to have rows. At least a 44px target with its label. |
| `Tooltip` | Radix Tooltip | `VoteStack`'s "Name voted yes". Never the only place a fact appears. |
| `AvatarStack` | `Avatar` | Overlapping avatars, each with an optional ring color (`Avatar`'s `ring`). `VoteStack` builds on it with the vote colors. |

Then the product components. All of these go in `components/realti/` and are server-safe unless marked client:

| Component | Props | Notes |
| --- | --- | --- |
| `HomeImage` | `cover?: string \| null; imageUrl?: string \| null; source: Source; street: string; className?; showCredit?; canAddPhoto?` | Uses the uploaded cover first, then `imageUrl`, then the placeholder (`docs/mockups/DesktopHomes.dc.html` no-image branch). `<img loading="lazy" decoding="async" referrerpolicy="no-referrer">` on an image, never `next/image`. Shows the "Image via <Site>" credit only when showing `imageUrl`. On error it falls back to the placeholder, so this is a client component. |
| `StatusPill` | `status: string \| null` | White pill with a colored dot. Uses the status phrases from `lib/criteria/format`. |
| `PriceText` | `cents: number \| null; size: "card" \| "detail" \| "panel"` | Bricolage, tabular figures. Shows "Price not entered" muted when null. |
| `StatLine` | `beds, baths, sqft, lotSqft` | "**4** bd **3** ba **3,180** sqft **2.1** ac". Skips nulls. |
| `StatGrid` | the same, plus `yearBuilt?` | The detail-page number-over-label grid. |
| `FitMeter` | `fit: {pass, fail, unknown, total} \| null` | Segments plus a label, per PARITY. The segments are `aria-hidden`; the label carries the meaning. |
| `VoteStack` | `voters` | Overlapping avatars ringed in the vote color, each with a tooltip "Name voted yes". |
| `VoteSummary` | `voters` | "2 yes, 1 maybe" or "No votes yet". |
| `VoteButtons` (client) | `value; onVote(v); variant: "card" \| "bar"; pending?` | "card": three 44px tinted buttons. "bar": a 48px segmented control with a solid selected state. Both use `aria-pressed`. |
| `ConfirmDialog` (client) | `title; body; confirmLabel; onConfirm \| formAction` | The destructive confirm. |

**`VoteButtons` is not `Segmented`.** Build both variants from plain `<button type="button" aria-pressed>` elements. `Segmented` is a radio group (`role="radio"` with `aria-checked`) for single-choice settings such as the Brief's room counts. The spec and `tests/ui/mobile-detail.spec.ts` find the vote controls with `getByRole("button", { name: "Yes" })`, and pressing the selected vote again clears it, which a radio group can't do.

Unit tests render-to-string each component's states. In the same commit, extend `tests/ui/session.ts` with `seedRichHousehold()`. Keep `seedHousehold()` unchanged. The rich seed has:
- the four mockup homes, two with a zillowstatic `imageUrl` and one with none;
- a brief that passes, unknowns, and fails one home;
- votes from Bea, Pat, and Rae matching `docs/mockups/Main.dc.html`;
- comments and household notes;
- one draft and one sent offer request.

### 4.3 Quick-vote action
`app/s/[searchId]/homes/[homeId]/actions.ts`: `quickVoteAction(searchId, homeId, vote: "yes" | "maybe" | "no" | null)` returns `{ ok: true } | { ok: false; code }`. It calls `setVote` or `clearVote`, then `revalidatePath(/s/<id>)`. Test it through the command layer.

### 4.4 The page
Rebuild `app/s/[searchId]/page.tsx` with no `legacy`. It follows PARITY § Homes list and spec § Homes list exactly:
- The header, and the Get started card. The card shows for the buyer when there are no homes, no brief, or no other members. It can be dismissed per search with localStorage, wrapped in try/catch.
- Search, a Filters `Sheet`, and sort, kept in the URL as today's params plus `view=` and `sort=`. The Filters sheet holds today's narrowing controls and the group-by. Its button reads "Show N homes", with a live count from `matchesHomeFilters`.
- The chips, the card grid, the desktop rail (`describeBrief` chips, people with "N to vote"), and the empty states per role.
- The card's More menu (`DropdownMenu`): Open home, Open on <site>, Copy address ("Copied" toast), and Remove home. Remove uses `ConfirmDialog` and `deleteHomeAction`, shown only when `canRemove`.
- Quick vote: `useOptimistic` plus `quickVoteAction`, then a toast "Voted yes" with Undo, which clears or restores the previous vote.
- Delete `home-browser.tsx` and `home-folds.tsx`. Delete `hold-menu.tsx` only if nothing else imports it (the legacy detail page may).

### 4.5 Tests
- Update the server-render tests that assert the old list markup to the new structure. Keep their behavior assertions.
- Add `tests/ui/homes-list.spec.ts` (phone and desktop):
  - cards show price, stats, and fit;
  - each chip filters and shows its count;
  - sort reorders;
  - the filters sheet applies;
  - quick vote, then Undo;
  - the More menu, then Copy address;
  - remove with confirm;
  - the empty states for buyer and family;
  - axe.
- Deliver the PARITY report.

---

## PR 5: home detail
Branch `feature/ui-overhaul-5-detail`, from PR 4's 4.2 commit. Rebuild `app/s/[searchId]/homes/[homeId]/page.tsx` per PARITY § Home detail and spec § Home detail:
- Phone hero and desktop banner.
- A swipeable photo strip with a "1 of N" counter, plus a full-screen viewer (a Dialog with a scroll-snap strip).
- **Add photos (buyer and partner):** the flow the server already has, `app/api/photos/token/route.ts`, then a Blob client upload, then `completePhotoAction`. Show the photo helper copy, and add per-photo delete where `canDelete`.
- Verdict card, fit rows, facts, and the conversation tabs, with household-note visibility exactly as `lib/homes/collaborate.ts` returns it.
- The offer card. The offer form moves into a `Sheet`, keeping today's offer actions, states, and disclaimers from the spec copy table.
- Remove with confirm.
- The phone vote bar replaces the tab bar on this route. Add your route kind to `rebuiltSubPages`: put `"detail"` in it in `lib/search-nav.ts`, in the commit that ships the rebuilt page and its back control. `SearchChrome` then drops the phone header, the tab bar, and its spacer here. Update the `rebuiltSubPages` test in `tests/ui/frame.test.ts`.
- Desktop gets the sticky decision panel.
- The share button uses `navigator.share` when available, otherwise it copies the link.
- Every form keeps its input on error (`useActionState`; actions return results instead of redirecting with `?error=`).
- Playwright for buyer, partner, family, and realtor visibility. PARITY report.

## PR 6: add home and edit facts
Branch `feature/ui-overhaul-6-add`, from 4.2. Per PARITY § Add home and spec § Add home:
- Paste-to-read with a 400 ms debounce, using the existing `previewListingAction`.
- A skeleton while reading, then the preview card (`HomeImage`, `StatLine`), then "Check the facts" rows with inline editing.
- The hidden `imageUrl` from PR 3, and the fixed Add home bar with the member names.
- The bulk import in a `Sheet`, and "Enter facts by hand".
- Duplicate and blocked notices as inline alerts.
- Input is preserved on errors.
- Rebuild `homes/[homeId]/edit` in the same style, with a "Read this listing again" button. The re-read path already exists from PR 3.
- Add your route kinds to `rebuiltSubPages`: put `"new"` and `"edit"` in it in `lib/search-nav.ts`, each in the commit that ships its rebuilt page with its close or back control and its bottom bar. Update the `rebuiltSubPages` test in `tests/ui/frame.test.ts`.
- Playwright and PARITY report.

## PR 7: brief
Branch `feature/ui-overhaul-7-brief`, from 4.2. Per PARITY § Brief and spec § Brief:
- Segmented controls, price/size tiles with select sheets, toggle chips, a city/state/ZIP tag input, the Must have / Nice to have switches, and the More rules sheet.
- The unsaved bar: dirty state, Discard, and Save brief, plus a beforeunload guard.
- The read-only sentence view for non-buyers.
- Saving goes through the existing `saveBrief` command. Read `app/s/[searchId]/criteria/actions.ts` and `brief-controls.tsx`, and keep the stored shape exactly.
- Playwright and PARITY report.

## PR 8: offers, people, settings, auth, switcher
Branch `feature/ui-overhaul-8-rest`, from 4.2. Per PARITY § Offers and spec § Offers, People, and Sign in:
- Offer cards with progress and actions per role.
- **People:** roster, pending invites with delivery failure and Resend, an invite `Sheet` with role descriptions, and your profile.
- `/s/[searchId]/settings` with the rename. Point the account menu's "Search settings" at it.
- **Sign in:** check-email (reading Better Auth's `?error=`), the invite states, and the switcher cards.
- Delete `app/legacy.css` and the legacy theme tokens if no page still uses `legacy` after PRs 4–8 merge. If any page still does, list it.
- Playwright and PARITY report.
