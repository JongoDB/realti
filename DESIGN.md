# Realti interface context

The existing product is the visual authority. Tokens live in `app/globals.css`:
white surfaces on `ground` (#f4f5f3), ink (#18212b), muted (#5b6470), and brand
(#1f4e5a). Use Bricolage for restrained display headings and Geist for body text.
Reuse `components/ui` controls, `SiteHeader`, existing card/control radii, and
visible brand focus rings. English, US content; evidence timestamps use UTC.

Search cards, home cards and manageable People rows share `TileMenu`, backed by
the existing Radix DropdownMenu. Its always-visible 44 px More button anchors
the same menu for keyboard, right-click and a stationary 500 ms touch/pen hold.
Screens place `TileMenuTrigger` in visual order: after the home photo strip,
before the search image/title, and at the end of a People row. The modal menu
consumes the outside press that dismisses it. Card focus outlines belong to the
article so a truncated title cannot clip them.
`docs/specs/search-management.md` owns the actions, permissions and cancellation
rules. `lib/tile-actions.ts` owns ordered action IDs; `lib/tile-hold.ts` owns hold
timing. Only physical clicks within 700 ms of firing are suppressed; keyboard
activation stays available. Existing ConfirmDialog and toaster own confirmation
and feedback.
`tests/ui/tile-menus.spec.ts` checks both widths, system appearances, axe and
focus; the tile-hold and tile-actions unit suites cover timing and role rules.
The application retains its specified light palette under dark system appearance.

The owner source desk at `/admin/state-rules` extends the Account layout. A
single column becomes two on desktop: budget and registration beside sources,
job receipts, and dated evidence. Evidence hashes use monospace; full permitted
text stays inside owner-only disclosures. Rights and spend state are explicit.
Registration stays on the page after save; errors preserve inputs, announce the
problem, and focus the affected field. Source ingestion uses a persisted request
ID, a last-attempt revision, a pending button, and an inline result. Shared Button,
Input, Label, and Textarea own their behavior. Rights choices are native radios.

Keyboard, non-admin denial, validation feedback and axe evidence live in
`tests/ui/state-rules.spec.ts`. The domain contract is `docs/specs/state-rules.md`.

Uncertain provider usage has a 24-hour retry cooldown. The owner can enter actual
Firecrawl dashboard credits through Settle, even while live ingestion is disabled.
Successful settlement releases the reservation and cooldown; the job displays the
recorded credits. Native number input owns this simple nonnegative integer entry.

Household intake at `/s/[searchId]/plan/intake` uses the same tokens in one phone
column, with native radio groups, selects, and date inputs (platform popup and
locale are intentional). Input/Label/Button own field and action styling. Inline
status/error text announces saves, retains answers on failure, and focuses errors.
Professional confirmation is an independent household form in a native disclosure;
it never attributes the click to the professional. The authoritative copy,
provenance and privacy contract is `docs/specs/plan.md` (RLT-44). Browser evidence:
`tests/ui/plan-intake.spec.ts`, including 320px, 200% zoom, and axe.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
| --- | --- | --- | --- | --- |
| Select/Listbox | Native select in intake fields | PLAN spec and existing native-control policy | Platform popup | plan-intake.spec.ts |
| Date | Shared Input with native date type | PLAN date-only preference and confirmation contract | Platform calendar | plan-intake.spec.ts |
| Form | Shared Input, Label, Button and LeaveGuard | PLAN spec and sibling Brief workflow | Household save and separate report | plan-intake.spec.ts |

Step completion is a reusable control in `components/realti/plan/step-completion.tsx`;
RLT-45c owns its placement and navigation. Shared Dialog owns modal focus trapping,
Escape and focus return; Button, Label and Textarea own action and field styling.
Professional work requires a household note and explicit Mark done myself. Plain
text notes wrap in the history list; time elements show UTC. Failed saves retain
input and focus the error; successful saves announce status. The component keeps
its trigger mounted across completion/reopen. A composing list must keep the
control mounted or transfer focus when moving its row. `tests/ui/plan-completion.spec.ts`
exercises the actual controls and Server Action on the existing E2E-only gallery,
using CORE-created Steps, at phone/desktop widths and 200% zoom.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
| --- | --- | --- | --- | --- |
| Completion dialog | Shared Dialog, StepCompletion | PLAN completion and CORE transitions | Required professional-work note; optional other note | plan-completion.spec.ts |
| Step history | StepHistory and readStepCompletion | PLAN events and current CORE Step access | Allowlisted attribution and notes | completion.test.ts, plan-completion.spec.ts |

Search management follows `docs/specs/search-management.md`. Search cards retain the
existing surface, cover, role/count phrase and family privacy. Owned cards precede
shared cards, which name their buyer. `/searches/new` reuses CreateSearchForm;
errors retain input and focus it. One `SearchSwitcher` uses the shared Radix
DropdownMenu on desktop and in the phone homes header, with 44px links, grouped
memberships, the current-page marker, and a disabled cap explanation. The account
menu uses the same redirect predicate for All searches. Browser and axe evidence:
`tests/ui/several-searches.spec.ts`, at 390/1280px in light and dark.

Search settings offers non-owners Leave this search, using the existing surface,
heading, and danger Button tokens. `ConfirmDialog` owns confirmation focus,
pending state, Escape and focus return; errors remain in its live description.
The Leave Server Action owns session identity and navigates to `/?left=1`, where
a single status line confirms the result. The behavior and copy authority is
`docs/specs/search-management.md` (RLT-139); browser proof and axe checks live in
`tests/ui/leave-search.spec.ts` at 390/1280px in light and dark themes.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
| --- | --- | --- | --- | --- |
| Leave confirmation | ConfirmDialog, Button | Search management, Leave search | Optional Deal warning | leave-search.spec.ts |

Search-card Leave uses the same `LeaveSearch` confirmation and Server Action as
Search settings. Partner, family and realtor menus place it last, after a
separator; buyers never get it. Cancelling or escaping returns to that card's
More button. The server supplies the existing buyer-name copy and reads all realtor-card
Participant flags in one SELECT in `loadSearchCards`. A Participant row with
`removed_at` null supplies the advisory warning; this read never opens a
transaction or repairs data. The Leave action owns actual retirement. Tile-menu proof
also covers the Leave dialog and Deal warning at both widths and appearances.

Homes list selection (`docs/specs/search-management.md`, RLT-135) reuses HomeCard,
Button and ConfirmDialog. A native checkbox covers each inert card; the brand ring
and check show its state. The selection bar replaces the phone tabs and floats at
the bottom of the desktop list column through its own sticky layout, including
when a scrollbar narrows the page. Search, filters and piles keep working and drop
hidden selections. Escape in the focused list search clears its query and keeps
selection mode. Dialog Cancel restores Remove; successful removal restores
the Homes heading. Batch result and failure copy live in `lib/copy/select-homes.ts`.
The shared home tile menu adds Select for buyers and partners, transfers focus after
its modal closes, and stays disabled in selection mode.
Browser evidence: `tests/ui/select-homes.spec.ts` and `tests/ui/tile-menus.spec.ts`
at 390 and 1280, keyboard, CDP hold, right-click and axe.
The existing palette remains light under both system color-scheme preferences.
The iPhone web shell follows `docs/specs/native-apps.md` (RLT-143). SearchChrome
continues to own role-based navigation through `searchNavItems`; the shell hides
the web TabBar and its spacer, and NativeShellBridge sends those same items to
the app. Headers and content retain the browser tokens and light color scheme.
Account's existing Add a passkey control delegates to native registration, and
the web passkey offer stays absent. ShareButton and VoteButtons delegate only
the shell's share and haptic effects. Browser and axe proof at 390px in both
system color preferences lives in `tests/ui/native-shell.spec.ts`.
